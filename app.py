import os
import re
import json
from typing import List, Dict, Optional, Tuple
import sys
from concurrent.futures import ThreadPoolExecutor

from flask import Flask, render_template, request, jsonify, Response, redirect, url_for
import subprocess
import threading
import uuid

app = Flask(__name__, template_folder="templates", static_folder="static", static_url_path="/static")


# --- 配置与可重命名后缀/重命名风格 ---
# 配置文件路径（与程序同目录）
CONFIG_PATH = os.path.join(os.path.dirname(__file__), "config.json")
EXT_LOCK = threading.Lock()
STYLES_LOCK = threading.Lock()


def _normalize_ext(ext: str) -> Optional[str]:
    """规范化后缀：
    - 添加前导点
    - 统一为小写
    - 仅允许字母数字，长度 1-10
    返回合法后缀（含点）或 None
    """
    if not ext:
        return None
    ext = ext.strip()
    if not ext:
        return None
    if not ext.startswith('.'):
        ext = '.' + ext
    ext = ext.lower()
    if not re.match(r"^\.[a-z0-9]{1,10}$", ext):
        return None
    return ext


def _load_config() -> Dict:
    try:
        with open(CONFIG_PATH, 'r', encoding='utf-8') as f:
            data = json.load(f) or {}
    except FileNotFoundError:
        data = {}
    except Exception:
        data = {}
    return data


def _save_config(partial: Dict) -> None:
    data = _load_config()
    data.update(partial or {})
    with open(CONFIG_PATH, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def _load_allowed_extensions_from_config() -> List[str]:
    data = _load_config()
    exts = data.get('allowed_extensions') or []

    normalized: List[str] = []
    for e in exts:
        ne = _normalize_ext(str(e))
        if ne and ne not in normalized:
            normalized.append(ne)
    if not normalized:
        normalized = ['.mp4', '.mkv']
    return normalized


def _save_allowed_extensions_to_config(exts: List[str]) -> None:
    _save_config({"allowed_extensions": sorted(exts)})


# 预置内置重命名风格
BUILTIN_STYLES: List[Dict[str, str]] = [
    {"key": "tmdb", "name": "TMDB - SxxExxx", "template": "{show} - S{season:02d}E{episode:03d}{ext}"},
    {"key": "dot", "name": "点号分隔", "template": "{show}.S{season:02d}E{episode:03d}{ext}"},
    {"key": "sxe", "name": "SxE", "template": "{show} - S{season}x{episode:03d}{ext}"},
]


def _styles_index(styles: List[Dict[str, str]]) -> Dict[str, Dict[str, str]]:
    return {s.get('key'): s for s in (styles or []) if s.get('key')}


def _load_styles_from_config() -> Tuple[Dict[str, Dict[str, str]], str, List[Dict[str, str]]]:
    """返回 (全部样式索引, 默认样式key, 自定义样式列表)"""
    data = _load_config()
    rs = data.get('rename_styles') or {}
    custom: List[Dict[str, str]] = rs.get('custom') or []
    default_key: str = rs.get('default') or 'tmdb'
    # 合并内置与自定义
    styles_map = _styles_index(BUILTIN_STYLES)
    for c in custom:
        k = c.get('key')
        if not k:
            continue
        styles_map[k] = {"key": k, "name": c.get('name') or k, "template": c.get('template') or ''}
    return styles_map, default_key, custom


def _save_styles_to_config(default_key: Optional[str] = None, custom: Optional[List[Dict[str, str]]] = None) -> None:
    data = _load_config()
    block = data.get('rename_styles') or {}
    if default_key is not None:
        block['default'] = default_key
    if custom is not None:
        block['custom'] = custom
    data['rename_styles'] = block
    _save_config(data)


# 初始加载配置
ALLOWED_EXTENSIONS = set(_load_allowed_extensions_from_config())
# 确保配置文件存在
_save_allowed_extensions_to_config(sorted(ALLOWED_EXTENSIONS))


def parse_season_episode(filename_without_ext: str) -> Tuple[Optional[int], Optional[int]]:
    """从文件名中解析季数与集数。
    支持样式：
    - S01E003 / s1e3 / Season 1 Episode 3
    - 第1季 第3集 / 第1季第3话 / 第1季第3回
    - EP03 / E03 / 第03集 / 第03话 / 第03回（仅集数）
    - 末尾数字（<=3位）作为集数的回退
    返回: (season, episode)，无法解析则对应为 None
    """
    name = filename_without_ext

    # 1) SxxExx (英文)
    m = re.search(r"(?i)s(?:eason)?[\s._-]*(\d{1,2})\s*e(?:p(?:isode)?)?[\s._-]*(\d{1,3})", name)
    if m:
        return int(m.group(1)), int(m.group(2))

    # 2) 中文：第X季...第Y集/话/回
    m = re.search(r"第\s*(\d{1,2})\s*季.*?第\s*(\d{1,3})\s*(?:集|话|回)", name)
    if m:
        return int(m.group(1)), int(m.group(2))

    # 3) 仅集数（英文 E/EP）
    m = re.search(r"(?i)e(?:p(?:isode)?)?[\s._-]*(\d{1,3})", name)
    season: Optional[int] = None
    episode: Optional[int] = int(m.group(1)) if m else None

    # 尝试获取季数（Sxx）
    m_season = re.search(r"(?i)s(?:eason)?[\s._-]*(\d{1,2})", name)
    if m_season:
        season = int(m_season.group(1))

    # 4) 中文仅集数
    if episode is None:
        m = re.search(r"第\s*(\d{1,3})\s*(?:集|话|回)", name)
        if m:
            episode = int(m.group(1))

    # 5) 回退：取结尾处的<=3位数字作为集数（避免年份等4位数字）
    if episode is None:
        m = re.search(r"(\d{1,3})(?!.*\d)", name)
        if m:
            episode = int(m.group(1))

    return season, episode


def _apply_style_template(template: str, show: str, season: int, episode: int, ext: str) -> str:
    # 允许 {show} {season} {episode} {ext}，season/episode 支持 :02d / :03d 之类的格式
    safe = {
        'show': show,
        'season': season,
        'episode': episode,
        'ext': ext.lower()
    }
    try:
        return template.format(**safe)
    except Exception:
        # 回退到 TMDB 风格
        return f"{show} - S{season:02d}E{episode:03d}{ext.lower()}"


def generate_new_name(show_name: str, season_number: int, episode_number: int, ext: str, style_key: Optional[str] = None, custom_template: Optional[str] = None) -> str:
    styles_map, default_key, _ = _load_styles_from_config()
    key = style_key or default_key or 'tmdb'
    template = custom_template or styles_map.get(key, {}).get('template') or "{show} - S{season:02d}E{episode:03d}{ext}"
    return _apply_style_template(template, show_name, season_number, episode_number, ext)


def build_preview(folder_path: str, show_name: str, season_number: int, season_mode: str = "auto", style_key: Optional[str] = None, custom_template: Optional[str] = None) -> List[Dict]:
    try:
        filenames = os.listdir(folder_path)
    except FileNotFoundError:
        return []

    def sort_key(name: str):
        # 忽略隐藏文件（以 '.' 开头）
        if name.startswith('.'):
            return float("inf")
        _, ext = os.path.splitext(name)
        if ext.lower() not in ALLOWED_EXTENSIONS:
            return float("inf")
        base, _ = os.path.splitext(name)
        _season, ep = parse_season_episode(base)
        return ep if ep is not None else float("inf")

    items: List[Dict] = []
    for filename in sorted(filenames, key=sort_key):
        # 忽略隐藏文件
        if filename.startswith('.'):
            continue
        src_path = os.path.join(folder_path, filename)
        if not os.path.isfile(src_path):
            continue

        base, ext = os.path.splitext(filename)
        if ext.lower() not in ALLOWED_EXTENSIONS:
            continue

        parsed_season, ep = parse_season_episode(base)
        if ep is None:
            items.append({
                "oldName": filename,
                "newName": "",
                "willRename": False,
                "reason": "未能从文件名中解析集数"
            })
            continue

        if season_mode == "fixed":
            used_season = season_number
        else:
            used_season = parsed_season if parsed_season is not None else season_number
        new_name = generate_new_name(show_name, used_season, ep, ext, style_key, custom_template)
        items.append({
            "oldName": filename,
            "newName": new_name,
            "willRename": filename != new_name,
            "seasonFrom": "auto" if (season_mode != "fixed" and parsed_season is not None) else "input",
            "parsedSeason": parsed_season,
            "dirPath": folder_path,
        })

    return items


def build_preview_sources(sources: List[str], show_name: str, season_number: int, season_mode: str = "auto", style_key: Optional[str] = None, custom_template: Optional[str] = None) -> List[Dict]:
    """从多个来源（文件或文件夹）构建预览列表。返回的每项都包含 dirPath。"""
    normalized_sources: List[str] = []
    for p in sources or []:
        if not p:
            continue
        path = str(p).strip()
        if path and os.path.exists(path) and path not in normalized_sources:
            normalized_sources.append(path)

    if not normalized_sources:
        return []

    # 记录目录出现顺序，便于稳定排序
    dir_order: Dict[str, int] = {}
    order = 0
    items: List[Dict] = []

    def ensure_dir_order(dp: str) -> int:
        nonlocal order
        if dp not in dir_order:
            dir_order[dp] = order
            order += 1
        return dir_order[dp]

    def handle_file(file_path: str) -> None:
        if not os.path.isfile(file_path):
            return
        dir_path = os.path.dirname(file_path)
        ensure_dir_order(dir_path)
        base = os.path.basename(file_path)
        name, ext = os.path.splitext(base)
        if ext.lower() not in ALLOWED_EXTENSIONS:
            return
        parsed_season, ep = parse_season_episode(name)
        if ep is None:
            items.append({
                "oldName": base,
                "newName": "",
                "willRename": False,
                "reason": "未能从文件名中解析集数",
                "dirPath": dir_path,
                "parsedSeason": parsed_season,
                "seasonFrom": "input",
            })
            return
        if season_mode == "fixed":
            used_season = season_number
        else:
            used_season = parsed_season if parsed_season is not None else season_number
        new_name = generate_new_name(show_name, used_season, ep, ext, style_key, custom_template)
        items.append({
            "oldName": base,
            "newName": new_name,
            "willRename": base != new_name,
            "seasonFrom": "auto" if (season_mode != "fixed" and parsed_season is not None) else "input",
            "parsedSeason": parsed_season,
            "dirPath": dir_path,
        })

    for src in normalized_sources:
        if os.path.isdir(src):
            dir_path = src
            ensure_dir_order(dir_path)
            try:
                names = os.listdir(dir_path)
            except FileNotFoundError:
                continue
            # 与单目录逻辑保持一致
            def sort_key(name: str):
                if name.startswith('.'):
                    return float('inf')
                _, e = os.path.splitext(name)
                if e.lower() not in ALLOWED_EXTENSIONS:
                    return float('inf')
                b, _ = os.path.splitext(name)
                _s, ep = parse_season_episode(b)
                return ep if ep is not None else float('inf')
            for filename in sorted(names, key=sort_key):
                if filename.startswith('.'):
                    continue
                full = os.path.join(dir_path, filename)
                if os.path.isfile(full):
                    handle_file(full)
        else:
            handle_file(src)

    # 对 items 排序：先按目录出现顺序，再按集数
    def item_sort_key(it: Dict):
        base, _ = os.path.splitext(it.get("newName") or it.get("oldName") or "")
        _s, ep = parse_season_episode(base)
        ep_val = ep if ep is not None else float('inf')
        return (dir_order.get(it.get("dirPath", ""), 10**9), ep_val)

    return sorted(items, key=item_sort_key)


# --- 重命名任务队列（进度跟踪）---
JOBS: Dict[str, Dict] = {}
JOBS_LOCK = threading.Lock()
HISTORY: List[Dict] = []
HISTORY_LOCK = threading.Lock()


def _start_job(items: List[Dict], folder_path: Optional[str], prepared_tasks: Optional[List[Dict]] = None) -> str:
    # 仅包含需要重命名的条目；并过滤无效任务
    if prepared_tasks is not None:
        # 仅保留需要重命名的任务；op 非 rename 一律跳过；newName 为空或与 oldName 相同跳过
        job_items: List[Dict] = []
        for t in prepared_tasks:
            op = (t.get("op") or "rename").lower()
            if op != "rename":
                continue
            old_name = t.get("oldName") or ""
            new_name = t.get("newName") or ""
            if not old_name or not new_name or old_name == new_name:
                continue
            job_items.append({
                "oldName": old_name,
                "newName": new_name,
                "op": "rename",
                "status": "pending",
                "error": "",
                "dirPath": t.get("dirPath") or folder_path or "",
            })
    else:
        job_items: List[Dict] = [
            {
                "oldName": it["oldName"],
                "newName": it["newName"],
                "op": "rename",
                "status": "pending",
                "error": "",
                "dirPath": it.get("dirPath") or folder_path or "",
            }
            for it in items if it.get("willRename")
        ]

    job_id = uuid.uuid4().hex[:12]
    job = {
        "folderPath": folder_path,
        "items": job_items,
        "counts": {
            "pending": len(job_items),
            "processing": 0,
            "done": 0,
            "error": 0,
            "total": len(job_items),
        },
        "finished": False,
        "createdAt": int(__import__('time').time()),
    }

    with JOBS_LOCK:
        JOBS[job_id] = job

    t = threading.Thread(target=_worker_rename, args=(job_id,), daemon=True)
    t.start()
    return job_id


def _worker_rename(job_id: str) -> None:
    with JOBS_LOCK:
        job = JOBS.get(job_id)
    if not job:
        return

    folder_path: str = job.get("folderPath") or ""

    # 将任务按目录分组，目录内避免目标名冲突；目录间可并行
    dir_to_items: Dict[str, List[Dict]] = {}
    for it in job["items"]:
        base_dir = it.get("dirPath") or folder_path
        dir_to_items.setdefault(base_dir, []).append(it)

    def process_dir(base_dir: str, items: List[Dict]) -> None:
        # 读取一次目录现有文件名，减少多次磁盘 exists 调用
        try:
            existing_names = set(os.listdir(base_dir))
        except Exception:
            existing_names = set()

        old_names = {it.get("oldName") for it in items}
        new_names = {it.get("newName") for it in items}

        # 计划内重复的新文件名检测，防止覆盖
        name_to_count: Dict[str, int] = {}
        for it in items:
            nn = it.get("newName") or ""
            if not nn:
                continue
            name_to_count[nn] = name_to_count.get(nn, 0) + 1
        for it in items:
            nn = it.get("newName") or ""
            if not nn:
                with JOBS_LOCK:
                    job["counts"]["pending"] -= 1
                    job["counts"]["error"] += 1
                    it["status"] = "error"
                    it["error"] = "无效的新文件名"
                it["__skip"] = True
                continue
            if name_to_count.get(nn, 0) > 1:
                with JOBS_LOCK:
                    job["counts"]["pending"] -= 1
                    job["counts"]["error"] += 1
                    it["status"] = "error"
                    it["error"] = "目标文件已存在（计划内重复）"
                it["__skip"] = True

        # 先快速失败：目标名在目录中已存在且不属于本次旧名集合
        for it in items:
            new_name = it.get("newName") or ""
            if it.get("__skip"):
                continue
            if (new_name in existing_names) and (new_name not in old_names):
                with JOBS_LOCK:
                    job["counts"]["pending"] -= 1
                    job["counts"]["error"] += 1
                    it["status"] = "error"
                    it["error"] = "目标文件已存在"
                it["__skip"] = True

        # 拓扑式调度：优先执行不受阻的重命名；仅在必要时用一个临时名打破循环
        remaining: Dict[str, Dict] = {it["oldName"]: it for it in items if not it.get("__skip")}
        pending_from_tmp: List[Dict] = []

        def do_rename_direct(it: Dict) -> None:
            old_path = os.path.join(base_dir, it["oldName"]) 
            new_path = os.path.join(base_dir, it["newName"]) 
            with JOBS_LOCK:
                job["counts"]["pending"] -= 1
                job["counts"]["processing"] += 1
                it["status"] = "processing"
            try:
                os.rename(old_path, new_path)
                with JOBS_LOCK:
                    job["counts"]["processing"] -= 1
                    job["counts"]["done"] += 1
                    it["status"] = "done"
                # 更新视图集合
                existing_names.add(it["newName"])  # 目录内现有名
            except OSError as e:
                with JOBS_LOCK:
                    job["counts"]["processing"] -= 1
                    job["counts"]["error"] += 1
                    it["status"] = "error"
                    it["error"] = str(e)

        # 循环：尽量执行所有“new 不在剩余 old 集合”的项
        while True:
            progressed = False
            old_set_now = set(remaining.keys())
            for old_name, it in list(remaining.items()):
                if it.get("newName") not in old_set_now:
                    do_rename_direct(it)
                    del remaining[old_name]
                    progressed = True
            if progressed:
                continue
            # 无可直接执行的项，若没有剩余则结束；否则打断一个循环
            if not remaining:
                break
            # 生成一个短临时名，移动一个节点到临时名并保留待最终提交
            # 预留/占用集合避免冲突
            reserved = set(existing_names) | set(remaining.keys()) | set(it.get("newName") for it in remaining.values())
            # 选取任意一个节点打断（更复杂可进行环检测并选环代表，这里简化）
            it0_key, it0 = next(iter(remaining.items()))
            _ext0 = os.path.splitext(it0_key)[1]
            counter = 0
            while True:
                tmp_name = f".openrename_{job_id}_{counter}{_ext0}"
                counter += 1
                if tmp_name not in reserved:
                    reserved.add(tmp_name)
                    break
            # 执行 old -> tmp
            old_path = os.path.join(base_dir, it0_key)
            tmp_path = os.path.join(base_dir, tmp_name)
            with JOBS_LOCK:
                job["counts"]["pending"] -= 1
                job["counts"]["processing"] += 1
                it0["status"] = "processing"
            try:
                os.rename(old_path, tmp_path)
                it0["__tmpName"] = tmp_name
                it0["__phase1_ok"] = True
                # 移出剩余集合；此时 it0 等待第二阶段
                del remaining[it0_key]
                pending_from_tmp.append(it0)
                # 由于释放了 it0 的旧名，其它项可能变为可直接执行
                existing_names.add(tmp_name)
                progressed = True
            except OSError as e:
                with JOBS_LOCK:
                    job["counts"]["processing"] -= 1
                    job["counts"]["error"] += 1
                    it0["status"] = "error"
                    it0["error"] = str(e)
                # 删除失败则放弃该项，避免死循环
                del remaining[it0_key]
            # 继续下一轮扫描
            if not progressed:
                break

        # 完成所有从临时名到目标名的收尾阶段
        for it in pending_from_tmp:
            if not it.get("__phase1_ok"):
                continue
            tmp_path = os.path.join(base_dir, it.get("__tmpName"))
            new_path = os.path.join(base_dir, it["newName"])
            try:
                os.rename(tmp_path, new_path)
                with JOBS_LOCK:
                    job["counts"]["processing"] -= 1
                    job["counts"]["done"] += 1
                    it["status"] = "done"
            except OSError as e:
                # 回滚：tmp -> old（尽量）
                try:
                    if os.path.exists(tmp_path):
                        os.rename(tmp_path, os.path.join(base_dir, it["oldName"]))
                except Exception:
                    pass
                with JOBS_LOCK:
                    job["counts"]["processing"] -= 1
                    job["counts"]["error"] += 1
                    it["status"] = "error"
                    it["error"] = str(e)

    # 跨目录并行处理，充分利用 I/O 等待时间；目录内仍保持顺序与一致性
    max_workers = min(4, max(1, len(dir_to_items)))
    try:
        with ThreadPoolExecutor(max_workers=max_workers) as executor:
            futures = [executor.submit(process_dir, d, its) for d, its in dir_to_items.items()]
            for f in futures:
                try:
                    f.result()
                except Exception:
                    # 单目录的异常已在内部标记到条目；这里忽略
                    pass
    finally:
        with JOBS_LOCK:
            job["finished"] = True

    # 写入历史
    with JOBS_LOCK:
        snapshot = {
            "jobId": job_id,
            "folderPath": job.get("folderPath"),
            "counts": job.get("counts"),
            "items": job.get("items"),
            "createdAt": job.get("createdAt"),
            "finishedAt": int(__import__('time').time()),
        }
    with HISTORY_LOCK:
        HISTORY.insert(0, snapshot)
        if len(HISTORY) > 50:
            HISTORY.pop()

@app.route('/api/history')
def api_history():
    with HISTORY_LOCK:
        return jsonify({"ok": True, "items": HISTORY})

@app.route('/api/history/<job_id>')
def api_history_one(job_id):
    with HISTORY_LOCK:
        for it in HISTORY:
            if it.get('jobId') == job_id:
                return jsonify({"ok": True, "item": it})
    return jsonify({"ok": False, "message": "未找到任务"}), 404

@app.route('/api/history/<job_id>/replay', methods=['POST'])
def api_history_replay(job_id):
    with HISTORY_LOCK:
        src = None
        for it in HISTORY:
            if it.get('jobId') == job_id:
                src = it
                break
    if not src:
        return jsonify({"ok": False, "message": "未找到任务"}), 404
    folder_path = src.get('folderPath')
    items = src.get('items') or []
    # 仅重放 rename 操作，跳过已错误的项
    replay_items = [
        {"oldName": it.get("oldName"), "newName": it.get("newName"), "op": "rename", "dirPath": it.get("dirPath"), "status": "pending", "error": ""}
        for it in items if it.get('status') in ("done", "error", "pending", "processing")
    ]
    return jsonify({"ok": True, "jobId": _start_job(replay_items, folder_path, prepared_tasks=replay_items)})

@app.route('/api/history/<job_id>', methods=['DELETE'])
def api_history_delete(job_id):
    with HISTORY_LOCK:
        idx = next((i for i, it in enumerate(HISTORY) if it.get('jobId') == job_id), -1)
        if idx >= 0:
            HISTORY.pop(idx)
            return jsonify({"ok": True})
    return jsonify({"ok": False, "message": "未找到任务"}), 404


@app.route("/")
def index():
    return render_template("index.html")

@app.route("/<path:path>")
def spa_fallback(path):
    # For SPA routing - any non-API route should serve the main index.html
    if not path.startswith('api/') and not path.startswith('static/'):
        return render_template("index.html")
    # Return 404 for other paths
    return "Not Found", 404


@app.route('/favicon.ico')
def favicon():
    # 返回实际图标文件
    try:
        here = os.path.dirname(__file__)
        path = os.path.join(here, 'favicon.ico')
        if os.path.exists(path):
            with open(path, 'rb') as f:
                data = f.read()
            return Response(data, mimetype='image/x-icon')
    except Exception:
        pass
    return Response(status=204)


@app.route("/api/choose-folder", methods=["POST"]) 
def choose_folder():
    # 本地运行：优先使用 macOS AppleScript 选择器，失败再回退到 tkinter
    # 说明：AppleScript 可避免某些系统上 tkinter 的图形依赖问题
    # 仅当系统为 Darwin 时尝试 AppleScript
    if sys.platform == 'darwin':
        try:
            script = 'set theFolder to choose folder with prompt "选择包含视频文件的文件夹"\nPOSIX path of theFolder'
            proc = subprocess.run(['osascript', '-e', script], capture_output=True, text=True)
            if proc.returncode == 0:
                directory = proc.stdout.strip()
                if directory:
                    try:
                        count = len(os.listdir(directory))
                    except Exception:
                        count = 0
                    return jsonify({"ok": True, "path": directory, "filesCount": count})
            else:
                # 用户可能取消；改为静默成功但无数据
                return jsonify({"ok": True, "path": "", "filesCount": 0})
        except Exception:
            pass

    # 回退到 tkinter
    try:
        from tkinter import Tk, filedialog
        root = Tk()
        root.withdraw()
        root.update()
        directory = filedialog.askdirectory(title="选择包含视频文件的文件夹")
        root.destroy()
        if not directory:
            return jsonify({"ok": True, "path": "", "filesCount": 0})
        try:
            count = len(os.listdir(directory))
        except Exception:
            count = 0
        return jsonify({"ok": True, "path": directory, "filesCount": count})
    except Exception as e:
        return jsonify({"ok": False, "message": f"无法打开文件夹选择器，请直接在输入框粘贴路径。错误: {e}"}), 500


@app.route("/api/choose-files", methods=["POST"])
def choose_files():
    """选择多个文件。macOS 使用 AppleScript 允许多选，其它平台回退到 tkinter。"""
    if sys.platform == 'darwin':
        try:
            script = (
                'set theFiles to choose file with prompt "选择文件（可多选）" with multiple selections allowed\n'
                'set outStr to ""\n'
                'repeat with f in theFiles\n'
                'set outStr to outStr & POSIX path of f & "\n"\n'
                'end repeat\n'
                'return outStr'
            )
            proc = subprocess.run(['osascript', '-e', script], capture_output=True, text=True)
            if proc.returncode == 0:
                lines = [ln.strip() for ln in proc.stdout.splitlines() if ln.strip()]
                normalized = [p for p in lines if os.path.exists(p)]
                return jsonify({"ok": True, "sources": normalized, "count": len(normalized)})
            else:
                return jsonify({"ok": True, "sources": [], "count": 0})
        except Exception:
            pass

    try:
        from tkinter import Tk, filedialog
        root = Tk()
        root.withdraw()
        root.update()
        files = filedialog.askopenfilenames(title="选择文件（可多选）")
        try:
            root.destroy()
        except Exception:
            pass
        sources = list(files) if files else []
        normalized = [s for s in sources if s and os.path.exists(s)]
        return jsonify({"ok": True, "sources": normalized, "count": len(normalized)})
    except Exception as e:
        return jsonify({"ok": False, "message": f"无法打开文件选择器，请直接在输入框粘贴路径。错误: {e}"}), 500


@app.route("/api/preview", methods=["POST"]) 
def api_preview():
    data = request.get_json(force=True)
    folder_path = (data.get("folderPath", "") or "").strip()
    sources = data.get("sources")  # 可选：文件/文件夹混合数组
    style_key = data.get("styleKey") or None
    custom_template = data.get("customTemplate") or None
    show_name = data.get("showName", "").strip()
    season_number = int(data.get("seasonNumber", 1))
    season_mode = (data.get("seasonMode", "auto") or "auto").lower()

    if sources and isinstance(sources, list):
        # 多源模式
        if not show_name:
            return jsonify({"ok": False, "message": "剧名不能为空"}), 400
        items = build_preview_sources(sources, show_name, season_number, season_mode, style_key, custom_template)
        detected_seasons = sorted({i.get("parsedSeason") for i in items if i.get("parsedSeason") is not None})
        return jsonify({"ok": True, "items": items, "detectedSeasons": detected_seasons})

    # 兼容单目录模式
    if not folder_path or not os.path.isdir(folder_path):
        return jsonify({"ok": False, "message": "无效的文件夹路径"}), 400
    if not show_name:
        return jsonify({"ok": False, "message": "剧名不能为空"}), 400

    items = build_preview(folder_path, show_name, season_number, season_mode, style_key, custom_template)
    detected_seasons = sorted({i.get("parsedSeason") for i in items if i.get("parsedSeason") is not None})
    return jsonify({"ok": True, "items": items, "detectedSeasons": detected_seasons})


@app.route("/api/rename", methods=["POST"]) 
def api_rename():
    data = request.get_json(force=True)
    folder_path = (data.get("folderPath", "") or "").strip()
    sources = data.get("sources")  # 可选：文件/文件夹混合数组
    style_key = data.get("styleKey") or None
    custom_template = data.get("customTemplate") or None
    show_name = data.get("showName", "").strip()
    season_number = int(data.get("seasonNumber", 1))
    season_mode = (data.get("seasonMode", "auto") or "auto").lower()
    tasks = data.get("tasks")  # 可选，允许前端传入自定义任务（重命名/删除）

    if sources and isinstance(sources, list):
        if not show_name:
            return jsonify({"ok": False, "message": "剧名不能为空"}), 400
        items = build_preview_sources(sources, show_name, season_number, season_mode, style_key, custom_template)
        job_id = _start_job(items, None, tasks)
    else:
        if not folder_path or not os.path.isdir(folder_path):
            return jsonify({"ok": False, "message": "无效的文件夹路径"}), 400
        if not show_name:
            return jsonify({"ok": False, "message": "剧名不能为空"}), 400
        items = build_preview(folder_path, show_name, season_number, season_mode, style_key, custom_template)
        job_id = _start_job(items, folder_path, tasks)
    return jsonify({"ok": True, "jobId": job_id})


@app.route("/api/job/<job_id>")
def api_job(job_id):  # 兼容旧 Python，无注解约束
    jid = job_id  # noqa: F841
    with JOBS_LOCK:
        job = JOBS.get(jid)
        if not job:
            return jsonify({"ok": False, "message": "未找到任务"}), 404
        # 复制轻量数据
        data = {
            "ok": True,
            "finished": job["finished"],
            "counts": job["counts"],
            "items": job["items"],
        }
        return jsonify(data)


# --- 重命名风格管理 API ---
@app.route('/api/styles', methods=['GET'])
def api_styles_get():
    styles_map, default_key, custom = _load_styles_from_config()
    all_styles = list(_styles_index(BUILTIN_STYLES).values()) + custom
    return jsonify({"ok": True, "styles": all_styles, "default": default_key})


@app.route('/api/styles', methods=['POST'])
def api_styles_add():
    data = request.get_json(force=True) or {}
    name = (data.get('name') or '').strip()
    template = (data.get('template') or '').strip()
    key = (data.get('key') or '').strip() or uuid.uuid4().hex[:8]
    if not name or not template:
        return jsonify({"ok": False, "message": "名称与模板均不能为空"}), 400
    with STYLES_LOCK:
        styles_map, default_key, custom = _load_styles_from_config()
        if key in styles_map:
            return jsonify({"ok": False, "message": "样式key已存在"}), 409
        custom.append({"key": key, "name": name, "template": template})
        _save_styles_to_config(default_key, custom)
        all_styles = list(_styles_index(BUILTIN_STYLES).values()) + custom
    return jsonify({"ok": True, "styles": all_styles, "default": default_key})


@app.route('/api/styles', methods=['PUT'])
def api_styles_update():
    data = request.get_json(force=True) or {}
    default_key = data.get('default')
    if not default_key:
        return jsonify({"ok": False, "message": "请提供 default"}), 400
    with STYLES_LOCK:
        styles_map, _dk, custom = _load_styles_from_config()
        if default_key not in styles_map:
            return jsonify({"ok": False, "message": "无此样式"}), 404
        _save_styles_to_config(default_key, custom)
        all_styles = list(_styles_index(BUILTIN_STYLES).values()) + custom
    return jsonify({"ok": True, "styles": all_styles, "default": default_key})


@app.route('/api/styles/<key>', methods=['DELETE'])
def api_styles_delete(key: str):
    with STYLES_LOCK:
        styles_map, default_key, custom = _load_styles_from_config()
        if key in _styles_index(BUILTIN_STYLES):
            return jsonify({"ok": False, "message": "内置样式不可删除"}), 400
        new_custom = [c for c in custom if c.get('key') != key]
        _save_styles_to_config(default_key, new_custom)
        all_styles = list(_styles_index(BUILTIN_STYLES).values()) + new_custom
    return jsonify({"ok": True, "styles": all_styles, "default": default_key})


# --- 后缀管理 API ---
@app.route("/api/exts", methods=["GET"])
def api_exts_get():
    with EXT_LOCK:
        exts = sorted(list(ALLOWED_EXTENSIONS))
    return jsonify({"ok": True, "extensions": exts})


@app.route("/api/exts", methods=["POST"])
def api_exts_add():
    data = request.get_json(force=True) or {}
    inputs = data.get('exts')
    if inputs is None:
        single = data.get('ext')
        inputs = [single] if single else []
    if not isinstance(inputs, list):
        return jsonify({"ok": False, "message": "参数应为 exts 数组或 ext 字符串"}), 400

    added: List[str] = []
    skipped: List[str] = []
    invalid: List[str] = []
    with EXT_LOCK:
        for e in inputs:
            ne = _normalize_ext(str(e))
            if not ne:
                invalid.append(str(e))
                continue
            if ne in ALLOWED_EXTENSIONS:
                skipped.append(ne)
            else:
                ALLOWED_EXTENSIONS.add(ne)
                added.append(ne)
        if added:
            _save_allowed_extensions_to_config(sorted(ALLOWED_EXTENSIONS))
        exts = sorted(list(ALLOWED_EXTENSIONS))
    return jsonify({"ok": True, "added": added, "skipped": skipped, "invalid": invalid, "extensions": exts})


@app.route("/api/exts", methods=["PUT"])
def api_exts_update():
    data = request.get_json(force=True) or {}
    old_ext = _normalize_ext(str(data.get('oldExt', '')))
    new_ext = _normalize_ext(str(data.get('newExt', '')))
    if not old_ext or not new_ext:
        return jsonify({"ok": False, "message": "无效的后缀格式（示例：.mp4 或 mp4）"}), 400
    with EXT_LOCK:
        if old_ext not in ALLOWED_EXTENSIONS:
            return jsonify({"ok": False, "message": f"原后缀不存在：{old_ext}"}), 404
        if new_ext in ALLOWED_EXTENSIONS and new_ext != old_ext:
            return jsonify({"ok": False, "message": f"目标后缀已存在：{new_ext}"}), 409
        ALLOWED_EXTENSIONS.discard(old_ext)
        ALLOWED_EXTENSIONS.add(new_ext)
        _save_allowed_extensions_to_config(sorted(ALLOWED_EXTENSIONS))
        exts = sorted(list(ALLOWED_EXTENSIONS))
    return jsonify({"ok": True, "extensions": exts, "updated": {"from": old_ext, "to": new_ext}})


@app.route("/api/exts", methods=["DELETE"])
def api_exts_delete():
    data = request.get_json(force=True) or {}
    inputs = data.get('exts')
    if inputs is None:
        single = data.get('ext')
        inputs = [single] if single else []
    if not isinstance(inputs, list) or not inputs:
        return jsonify({"ok": False, "message": "请提供要删除的后缀 exts 或 ext"}), 400
    removed: List[str] = []
    invalid: List[str] = []
    with EXT_LOCK:
        for e in inputs:
            ne = _normalize_ext(str(e))
            if not ne:
                invalid.append(str(e))
                continue
            if ne in ALLOWED_EXTENSIONS:
                ALLOWED_EXTENSIONS.remove(ne)
                removed.append(ne)
        if removed:
            # 避免删空，至少保留一种后缀
            if not ALLOWED_EXTENSIONS:
                # 回滚最后一次删除
                for r in removed:
                    ALLOWED_EXTENSIONS.add(r)
                return jsonify({"ok": False, "message": "至少保留一种后缀"}), 400
            _save_allowed_extensions_to_config(sorted(ALLOWED_EXTENSIONS))
        exts = sorted(list(ALLOWED_EXTENSIONS))
    return jsonify({"ok": True, "removed": removed, "invalid": invalid, "extensions": exts})


if __name__ == "__main__":
    # 关闭 debug 与 reloader，避免多进程/多线程引起的系统资源与兼容性问题
    app.run(host="127.0.0.1", port=5001, debug=False, use_reloader=False)



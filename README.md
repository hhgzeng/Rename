# OpenRename · 批量重命名（本地版）

基于 Flask 的本地批量重命名工具，支持自动解析剧集季/集并按 TMDB 等风格重命名，内置前端单页应用，开箱即用。

## 功能特性
- 多源选择：可同时选择多个文件夹与文件，也可手动粘贴路径。
- 自动解析：支持 S01E003/s1e3、中文“第1季第3集/话/回”、仅 E03/EP03，无法识别时回退到“结尾≤3位数字”。
- 命名风格：内置 TMDB、点号分隔、SxE；支持自定义模板，占位符 `{show}`、`{season}`、`{episode}`、`{ext}`，可用 `:02d`、`:03d` 格式化。
- 后缀白名单：默认 `.mp4`、`.mkv`，可在 UI 增/改/删。
- 预览与编辑：分组预览、行内编辑、可标记跳过。
- 安全改名：自动避让冲突与循环依赖，必要时使用临时名；跨目录并行处理。
- 历史任务：保留最近记录并支持重放。

## 环境要求
- Python 3.8+
- macOS/Windows/Linux 均可
  - macOS 优先使用 AppleScript 系统选择器
  - 其他平台回退到 tkinter（若不可用，可直接粘贴路径）

## 快速开始
1) 安装依赖
```bash
pip install -r requirements.txt
```
2) 启动服务
```bash
python app.py
```
3) 打开浏览器访问 `http://127.0.0.1:5001`

可使用 `examples/` 目录中的示例文件进行测试。

## 使用指南
1) 在“重命名”页添加来源（文件或文件夹，支持多选），也可粘贴路径添加。
2) 填写“剧名”，选择“季数模式/季数”。季数模式为“自动”时优先采用文件名中的季数，否则使用输入的固定季。
3) 选择命名风格或使用自定义模板（如 `{show} - S{season:02d}E{episode:03d}{ext}`）。
4) 点击“刷新预览”，核对结果；可在“新文件名”列中修改或将行标记为“跳过”。
5) 点击“执行重命名”，在进度区查看处理状态；完成后可在“历史任务”查看并重放。

### 模板占位符
- `{show}`：剧名
- `{season}`：季（可 `:02d` 补零）
- `{episode}`：集（常用 `:03d` 补零）
- `{ext}`：原扩展名（含点、小写，如 `.mp4`）

## 配置文件
根目录 `config.json` 保存本地配置（已加入 `.gitignore`，不建议提交）：
```json
{
  "allowed_extensions": [".mkv", ".mp4"],
  "rename_styles": {
    "default": "tmdb",
    "custom": [
      { "key": "mykey", "name": "我的模板", "template": "{show}.S{season:02d}E{episode:03d}{ext}" }
    ]
  }
}
```
这些内容由“后缀管理”“设置/风格”操作自动写入。

## API（可选）
- 选择：`POST /api/choose-folder`、`POST /api/choose-files`
- 预览/执行：`POST /api/preview`、`POST /api/rename`、`GET /api/job/<jobId>`
- 历史：`GET /api/history`、`GET /api/history/<jobId>`、`POST /api/history/<jobId>/replay`、`DELETE /api/history/<jobId>`
- 风格：`GET/POST/PUT/DELETE /api/styles`
- 后缀：`GET/POST/PUT/DELETE /api/exts`

字段与示例可见 `app.py` 中各路由实现。

## 注意
- 工具仅用于本地文件重命名，无鉴权与隔离，请勿直接暴露到公网。
- 端口与监听地址可在 `app.py` 末尾的 `app.run(...)` 修改（默认 `127.0.0.1:5001`）。

## 目录结构
- `app.py`：后端服务与核心逻辑
- `templates/`：前端入口 `index.html`
- `static/js/components/`：前端组件（重命名/后缀管理/设置/历史）
- `examples/`：示例媒体文件
- `config.json`：本地配置（已忽略）

欢迎提交问题与改进建议！

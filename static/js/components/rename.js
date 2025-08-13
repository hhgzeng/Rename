// Rename page component
(function() {
  let sources = [];
  let currentJobId = null;
  let isRenaming = false;

  // Local state persistence
  const LS_KEY = 'openrename_state_v1';
  
  function saveState(extra = {}) {
    try {
      const showNameEl = document.getElementById('showName');
      const seasonNumberEl = document.getElementById('seasonNumber');
      const seasonModeEl = document.getElementById('seasonMode');
      const styleKeyEl = document.getElementById('styleKey');
      const customTemplateEl = document.getElementById('customTemplate');
      
      const state = {
        sources,
        showName: showNameEl ? showNameEl.value.trim() : '',
        seasonNumber: Number(seasonNumberEl?.value || 1),
        seasonMode: seasonModeEl?.value || 'auto',
        styleKey: styleKeyEl?.value || '',
        customTemplate: customTemplateEl?.value || '',
        jobId: currentJobId,
        ...extra
      };
      localStorage.setItem(LS_KEY, JSON.stringify(state));
      if (styleKeyEl?.value) {
        localStorage.setItem('openrename_last_style_key', styleKeyEl.value);
      }
    } catch (e) { /* ignore */ }
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      if (!raw) return;
      const s = JSON.parse(raw);
      
      if (Array.isArray(s.sources)) sources = s.sources;
      
      const showNameEl = document.getElementById('showName');
      const seasonNumberEl = document.getElementById('seasonNumber');
      const seasonModeEl = document.getElementById('seasonMode');
      const styleKeyEl = document.getElementById('styleKey');
      const customTemplateEl = document.getElementById('customTemplate');
      
      if (showNameEl && typeof s.showName === 'string') showNameEl.value = s.showName;
      if (seasonNumberEl && s.seasonNumber) seasonNumberEl.value = s.seasonNumber;
      if (seasonModeEl && s.seasonMode) seasonModeEl.value = s.seasonMode;
      if (styleKeyEl && s.styleKey) styleKeyEl.value = s.styleKey;
      if (customTemplateEl && typeof s.customTemplate === 'string') customTemplateEl.value = s.customTemplate;
      
      const shouldResume = localStorage.getItem('openrename_auto_resume') === '1';
      if (shouldResume && s.jobId) {
        currentJobId = s.jobId;
        setTimeout(() => pollJob(currentJobId), 120);
      }
      
      renderSources();
    } catch (e) { /* ignore */ }
  }

  function getDebounce() {
    const v = Number(localStorage.getItem('openrename_debounce_ms') || '300');
    return isNaN(v) ? 300 : Math.min(1000, Math.max(100, v));
  }

  function schedulePreview(delay) {
    const useDelay = typeof delay === 'number' ? delay : getDebounce();
    if (window.__preview_timer) clearTimeout(window.__preview_timer);
    const refreshHint = document.getElementById('refreshHint');
    if (refreshHint) refreshHint.textContent = '即将刷新…';
    window.__preview_timer = setTimeout(() => {
      try { refreshPreview(); } catch (e) {}
      setTimeout(() => {
        if (refreshHint) refreshHint.textContent = '';
      }, 600);
    }, useDelay);
  }

  async function updateExtHint() {
    try {
      const res = await fetch('/api/exts');
      const data = await res.json();
      if (data.ok) {
        const exts = data.extensions || [];
        const hint = exts.slice(0, 4).join(' / ');
        const extHint = document.getElementById('extHint');
        if (extHint) {
          extHint.textContent = hint ? `当前可重命名后缀：${hint}` : '当前可重命名后缀：—';
        }
      }
    } catch (e) { /* ignore */ }
  }

  function renderSources() {
    const sourcesList = document.getElementById('sourcesList');
    if (!sourcesList) return;
    
    if (!sources || sources.length === 0) {
      sourcesList.innerHTML = '<div class="text-sm text-gray-400 px-3 py-2">未选择来源</div>';
      return;
    }
    
    sourcesList.innerHTML = sources.map((p, idx) => `
      <div class="flex items-center justify-between gap-3 px-3 py-2">
        <div class="flex-1 min-w-0">
          <div class="truncate" title="${p}">${p}</div>
        </div>
        <div class="shrink-0 flex items-center gap-2">
          <button data-idx="${idx}" class="remove-source px-2 py-1 text-sm rounded bg-gray-100 hover:bg-gray-200">移除</button>
        </div>
      </div>`).join('');
      
    sourcesList.querySelectorAll('.remove-source').forEach(btn => {
      btn.addEventListener('click', () => {
        const i = Number(btn.getAttribute('data-idx'));
        sources.splice(i, 1);
        renderSources();
        schedulePreview();
      });
    });
    saveState();
  }

  function refreshSeasonInputState() {
    const seasonMode = document.getElementById('seasonMode');
    const seasonNumber = document.getElementById('seasonNumber');
    
    if (seasonMode && seasonNumber) {
      if (seasonMode.value === 'fixed') {
        seasonNumber.removeAttribute('disabled');
      } else {
        seasonNumber.setAttribute('disabled', 'disabled');
      }
    }
  }

  async function refreshPreview() {
    try {
      const tbody = document.getElementById('tbody');
      if (!tbody) return;
      
      // Skeleton rows
      tbody.innerHTML = Array.from({length: 4}).map(() =>
        `<tr><td colspan="4" class="px-6 py-4">
          <div class="skeleton h-4 w-2/3 rounded"></div>
          <div class="skeleton h-3 w-1/3 rounded mt-2"></div>
        </td></tr>`
      ).join('');
      
      const showNameEl = document.getElementById('showName');
      const seasonNumberEl = document.getElementById('seasonNumber');
      const seasonModeEl = document.getElementById('seasonMode');
      const styleKeyEl = document.getElementById('styleKey');
      const customTemplateEl = document.getElementById('customTemplate');
      
      const payload = {
        sources,
        showName: showNameEl ? showNameEl.value.trim() : '',
        seasonNumber: Number(seasonNumberEl?.value || 1),
        seasonMode: seasonModeEl?.value || 'auto',
        styleKey: styleKeyEl?.value || '',
        customTemplate: customTemplateEl?.value || ''
      };
      
      saveState();
      
      const res = await fetch('/api/preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      
      const data = await res.json();
      if (!data.ok) {
        notify(data.message || '预览失败', 'error');
        return;
      }
      
      const items = data.items || [];
      const seasons = (data.detectedSeasons || []).map(s => `S${String(s).padStart(2, '0')}`).join('、');
      const detectedSeasons = document.getElementById('detectedSeasons');
      if (detectedSeasons) {
        detectedSeasons.textContent = seasons ? `自动识别季数：${seasons}` : '';
      }
      
      if (!items.length) {
        tbody.innerHTML = '<tr><td colspan="4" class="px-5 py-5 text-center text-gray-400">没有可处理的视频文件</td></tr>';
        const btnRename = document.getElementById('btnRename');
        if (btnRename) btnRename.classList.add('hidden');
        return;
      }
      
      // Group items by directory and render
      const groups = {};
      items.forEach(it => {
        const d = it.dirPath || '—';
        (groups[d] = groups[d] || []).push(it);
      });
      
      function renderRow(item, groupId) {
        const newName = item.newName ? item.newName : '-';
        const hasAction = item.willRename && newName !== '-';
        const statusBadge = item.willRename
          ? '<span class="badge badge-success">将重命名</span>'
          : (item.reason ? `<span class=\"badge badge-warn\">${item.reason}</span>` : '<span class="badge badge-neutral">无需更改</span>');
        const status = hasAction
          ? `<div class=\"flex items-center gap-3\">${statusBadge}<button data-role=\"skip\" class=\"text-gray-500 hover:text-gray-800 underline decoration-dotted text-sm\">设为跳过</button></div>`
          : statusBadge;
        let seasonTag = '-';
        if (newName !== '-') {
          const m = newName.match(/\sS(\d{2})E/);
          seasonTag = m ? m[1] : '-';
        }
        const fromBadge = item.seasonFrom === 'auto'
          ? '<span class="text-xs px-2 py-0.5 rounded-full bg-sky-100 text-sky-700">自动</span>'
          : '<span class="text-xs px-2 py-0.5 rounded-full bg-gray-100 text-gray-700">固定</span>';
        const dir = item.dirPath ? `<div class="text-xs text-gray-500 mt-1 max-w-[380px] truncate" title="${item.dirPath}">${item.dirPath}</div>` : '';
        
        return `<tr class=\"row-appear\" data-old=\"${item.oldName}\" data-dir=\"${item.dirPath || ''}\" data-group=\"${groupId}\">
          <td class="px-6 py-4">
            <div>${item.oldName}</div>
            ${dir}
          </td>
          <td class="px-6 py-4">
            <div class=\"flex items-center gap-3\">
              <input data-role=\"newname\" type=\"text\" value=\"${newName}\" class=\"w-full max-w-[560px] rounded-lg border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 h-11 px-4 text-base\" />
            </div>
          </td>
          <td class="px-6 py-4">
            <div class="flex items-center gap-2">
              <span class="font-mono text-sm px-2 py-0.5 rounded-full bg-gray-100 text-gray-700">S${seasonTag}</span>
              ${fromBadge}
            </div>
          </td>
          <td class="px-6 py-4">${status}</td>
        </tr>`;
      }
      
      function renderGroup(dir, list) {
        const id = 'grp_' + encodeURIComponent(dir).replace(/%/g, '_');
        const label = dir.split('/').pop() || dir;
        return `
          <tr class="bg-gray-50">
            <td colspan="4" class="px-6 py-2">
              <button class="text-sm text-gray-700 hover:underline" data-role="toggle" data-target="${id}" data-label="${label}">▼ ${label}</button>
            </td>
          </tr>
          ${list.map(it => renderRow(it, id)).join('')}
        `;
      }
      
      tbody.innerHTML = Object.entries(groups).map(([dir, list]) => renderGroup(dir, list)).join('');
      
      requestAnimationFrame(() => {
        document.querySelectorAll('tr.row-appear').forEach(r => r.classList.add('row-in'));
      });
      
      const willDo = items.some(i => i.willRename);
      const btnRename = document.getElementById('btnRename');
      if (btnRename) {
        if (willDo) btnRename.classList.remove('hidden');
        else btnRename.classList.add('hidden');
      }
      
      attachRowActionHandlers();
      attachToggleHandlers();
      
    } catch (e) {
      notify('预览失败：' + e, 'error');
    }
  }

  function attachRowActionHandlers() {
    const tbody = document.getElementById('tbody');
    if (!tbody || tbody.__rowActionsBound) return;
    tbody.__rowActionsBound = true;
    tbody.addEventListener('click', (e) => {
      const target = e.target;
      if (!(target instanceof HTMLElement)) return;
      if (target.matches('button[data-role="skip"]')) {
        const tr = target.closest('tr');
        if (!tr) return;
        const statusCell = tr.children[3];
        tr.setAttribute('data-op', 'skip');
        statusCell.innerHTML = '<div class="flex items-center gap-3"><span class="badge badge-neutral">已跳过</span><button data-role="resume" class="text-emerald-700 hover:text-emerald-800 underline decoration-dotted text-sm">恢复</button></div>';
      } else if (target.matches('button[data-role="resume"]')) {
        const tr = target.closest('tr');
        if (!tr) return;
        const statusCell = tr.children[3];
        tr.removeAttribute('data-op');
        statusCell.innerHTML = '<div class="flex items-center gap-3"><span class="badge badge-success">将重命名</span><button data-role="skip" class="text-gray-500 hover:text-gray-800 underline decoration-dotted text-sm">设为跳过</button></div>';
      }
    });
  }

  function attachToggleHandlers() {
    const tbody = document.getElementById('tbody');
    if (!tbody) return;
    
    tbody.querySelectorAll('button[data-role="toggle"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-target');
        const label = btn.getAttribute('data-label') || '';
        if (!id) return;
        const rows = tbody.querySelectorAll(`tr[data-group="${id}"]`);
        if (!rows.length) return;
        const isVisible = !rows[0].hasAttribute('hidden');
        if (isVisible) {
          rows.forEach(r => r.setAttribute('hidden', ''));
          btn.textContent = '▶ ' + label;
        } else {
          rows.forEach(r => r.removeAttribute('hidden'));
          btn.textContent = '▼ ' + label;
        }
      });
    });
  }

  function renderProgress(counts, dirCounts) {
    const total = counts.total || 0;
    const done = counts.done || 0;
    const processing = counts.processing || 0;
    const pending = counts.pending || 0;
    const percentDone = total ? Math.round(done * 100 / total) : 0;
    const percentProcessing = total ? Math.round(processing * 100 / total) : 0;
    const percentPending = Math.max(0, 100 - percentDone - percentProcessing);
    
    const dirHtml = Object.entries(dirCounts || {}).map(([dir, c]) => {
      const d = c.done || 0, p = c.processing || 0, w = c.pending || 0, t = c.total || 0;
      return `<div class="text-xs text-gray-600"><span class="font-mono text-gray-700" title="${dir}">${(dir.split('/').pop() || dir)}</span>：已完成 ${d}，处理中 ${p}，待处理 ${w}（共 ${t}）</div>`;
    }).join('');
    
    return `
      <div class="mt-3">
        <div class="h-2 w-full bg-gray-100 rounded overflow-hidden flex">
          <div class="bg-emerald-500" style="width:${percentDone}%"></div>
          <div class="bg-amber-400" style="width:${percentProcessing}%"></div>
          <div class="bg-gray-300" style="width:${percentPending}%"></div>
        </div>
        <div class="mt-2 text-xs text-gray-600">
          <span class="mr-3">已完成 ${done}</span>
          <span class="mr-3">处理中 ${processing}</span>
          <span>待处理 ${pending}</span>
        </div>
        <div class="mt-1 space-y-0.5">${dirHtml}</div>
      </div>`;
  }

  async function pollJob(jobId) {
    if (!jobId) return;
    try {
      const res = await fetch(`/api/job/${jobId}`);
      const data = await res.json();
      if (!data.ok) {
        currentJobId = null;
        saveState();
        return;
      }
      
      // Calculate directory counts
      const dirCounts = {};
      if (Array.isArray(data.items)) {
        data.items.forEach(it => {
          const dir = it.dirPath || '—';
          dirCounts[dir] = dirCounts[dir] || {pending: 0, processing: 0, done: 0, total: 0};
          dirCounts[dir].total++;
          if (it.status === 'done') dirCounts[dir].done++;
          else if (it.status === 'processing') dirCounts[dir].processing++;
          else dirCounts[dir].pending++;
        });
      }
      
      const progHtml = renderProgress(data.counts, dirCounts);
      const host = document.getElementById('progressHost');
      if (host) {
        host.innerHTML = progHtml;
        host.setAttribute('aria-live', 'polite');
      }
      
      const tbody = document.getElementById('tbody');
      if (Array.isArray(data.items) && tbody) {
        data.items.forEach(it => {
          const row = Array.from(tbody.querySelectorAll('tr[data-old]')).find(r => r.getAttribute('data-old') === it.oldName);
          if (row) {
            const cell = row.children[3];
            if (cell) {
              let label = '';
              if (it.status === 'done') label = '<span class="badge badge-success">已处理</span>';
              else if (it.status === 'processing') label = '<span class="badge badge-warn">处理中</span>';
              else if (it.status === 'pending') label = '<span class="badge badge-neutral">待处理</span>';
              else label = `<span class="badge badge-error">错误</span>`;
              cell.innerHTML = label;
            }
          }
        });
      }
      
      if (!data.finished) {
        setTimeout(() => pollJob(jobId), 600);
      } else {
        const btnRename = document.getElementById('btnRename');
        if (btnRename) {
          btnRename.disabled = false;
          btnRename.textContent = '执行重命名';
        }
        currentJobId = null;
        saveState();
        isRenaming = false;
      }
    } catch (e) {
      setTimeout(() => pollJob(jobId), 1200);
    }
  }

  async function initStyles() {
    try {
      const res = await fetch('/api/styles');
      const data = await res.json();
      if (data.ok) {
        const styleKey = document.getElementById('styleKey');
        if (styleKey) {
          const opts = (data.styles || []).map(s => `<option value="${s.key}">${s.name}</option>`).join('');
          styleKey.innerHTML = opts;
          if (!styleKey.value && data.default) styleKey.value = data.default;
        }
      }
    } catch (e) { /* ignore */ }
  }

  // Register the rename page route
  router.addRoute('/rename', async () => {
    const container = document.getElementById('pageContainer');
    container.innerHTML = `
      <div class="py-8 px-6">
        <h1 class="text-2xl font-bold mb-6 text-center">批量重命名（TMDB 风格）</h1>

        <!-- 第一行：来源选择（整行展示） -->
        <div class="mb-6">
          <div class="">
            <h2 class="text-lg font-semibold text-gray-900">来源选择（支持文件与文件夹，多选）</h2>
            <div class="mt-4">
              <div class="flex flex-wrap gap-3">
                <button id="btnChooseDir" class="inline-flex items-center px-5 py-2.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 text-base">选择文件夹</button>
                <button id="btnChooseFiles" class="inline-flex items-center px-5 py-2.5 rounded-lg bg-indigo-600/90 text-white hover:bg-indigo-700 text-base">选择文件</button>
                <button id="btnClearSources" class="inline-flex items-center px-4 py-2.5 rounded-lg bg-gray-100 text-gray-700 hover:bg-gray-200 border">清空</button>
              </div>

              <div class="mt-4 grid grid-cols-1 gap-3">
                <div>
                  <label class="block text-base font-medium text-gray-700">手动添加路径</label>
                  <div class="mt-2 flex items-center gap-2">
                    <input id="manualPath" type="text" placeholder="粘贴文件或文件夹路径后点击添加" class="flex-1 rounded-lg border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 text-base h-11 px-4" />
                    <button id="btnAddPath" class="inline-flex items-center px-4 py-2.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700">添加</button>
                  </div>
                </div>
              </div>

              <p id="extHint" class="mt-3 text-sm text-gray-600"></p>
              <div class="mt-3" id="sourcesWrap">
                <div class="text-sm text-gray-700 mb-2">已选来源：</div>
                <div id="sourcesList" class="rounded-lg border border-gray-200 bg-white divide-y"></div>
              </div>
              <p class="mt-2 text-xs text-gray-400">说明：可多次点击"选择文件/文件夹"追加，或粘贴路径后点"添加"。</p>
            </div>
          </div>
        </div>

        <!-- 第二行：剧名与季设置（整行展示） -->
        <div class="mb-6">
          <div class="">
            <h2 class="text-lg font-semibold text-gray-900">剧名与季设置</h2>
            <div class="mt-4 grid grid-cols-1 gap-4">
              <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label class="block text-base font-medium text-gray-700">剧名</label>
                  <input id="showName" type="text" placeholder="例如：斗破" class="mt-2 w-full rounded-lg border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 text-base h-11 px-4" />
                </div>
                <div>
                  <label class="block text-base font-medium text-gray-700">季数模式</label>
                  <select id="seasonMode" class="mt-2 w-full rounded-lg border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 text-base h-11 px-3">
                    <option value="auto" selected>自动（优先文件）</option>
                    <option value="fixed">固定（强制使用）</option>
                  </select>
                </div>
                <div>
                  <label class="block text-base font-medium text-gray-700">季数</label>
                  <input id="seasonNumber" type="number" value="1" min="1" class="mt-2 w-full rounded-lg border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 text-base h-11 px-4" />
                </div>
              </div>
              <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label class="block text-base font-medium text-gray-700">命名风格</label>
                  <select id="styleKey" class="mt-2 w-full rounded-lg border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 text-base h-11 px-3"></select>
                </div>
                <div class="md:col-span-2">
                  <label class="block text-base font-medium text-gray-700">自定义模板</label>
                  <input id="customTemplate" type="text" placeholder="{show} - S{season:02d}E{episode:03d}{ext}" class="mt-2 w-full rounded-lg border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 text-base h-11 px-4" />
                  <p class="text-xs text-gray-500 mt-1">占位符：{show}、{season}、{episode}、{ext}；支持格式化如 {season:02d}、{episode:03d}</p>
                </div>
              </div>
              <p id="detectedSeasons" class="text-sm text-gray-500"></p>
            </div>
          </div>
        </div>

        <div class="">
          <div class="px-0 py-3 border-b supports-[backdrop-filter]:sticky supports-[backdrop-filter]:top-0 supports-[backdrop-filter]:z-20">
            <div class="flex items-center justify-between">
              <h2 class="text-lg font-semibold">重命名预览</h2>
              <div class="flex items-center gap-2">
                <span id="refreshHint" class="text-xs text-gray-500"></span>
                <button id="btnRefresh" class="btn focus-ring inline-flex items-center px-4 py-2 rounded-lg bg-gray-800 text-white hover:bg-black text-sm" aria-label="刷新预览">刷新预览</button>
                <button id="btnRename" class="btn focus-ring hidden inline-flex items-center px-5 py-2.5 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 text-base shadow-sm">执行重命名</button>
              </div>
            </div>
          </div>
          <div id="progressHost" class="mt-2"></div>
          <div class="p-0 overflow-x-auto mt-2">
            <table class="min-w-full text-base">
              <thead class="bg-gray-100 sticky top-0 z-10">
                <tr>
                  <th class="text-left px-6 py-4 font-medium text-gray-700">原文件名 / 所在目录</th>
                  <th class="text-left px-6 py-4 font-medium text-gray-700">新文件名 / 操作</th>
                  <th class="text-left px-6 py-4 font-medium text-gray-700">季</th>
                  <th class="text-left px-6 py-4 font-medium text-gray-700">状态</th>
                </tr>
              </thead>
              <tbody id="tbody" class="divide-y">
                <tr>
                  <td colspan="4" class="px-6 py-12 text-center text-gray-400">准备就绪，点击上方"预览"查看重命名计划</td>
                </tr>
              </tbody>
            </table>
          </div>
        </div>

        <footer class="text-center text-xs text-gray-400 mt-8">本地运行，仅在你的电脑上生效</footer>
      </div>
    `;

    // Initialize page functionality
    await initStyles();
    await updateExtHint();
    loadState();
    refreshSeasonInputState();

    // Event listeners
    const seasonMode = document.getElementById('seasonMode');
    const seasonNumber = document.getElementById('seasonNumber');
    const showName = document.getElementById('showName');
    const styleKey = document.getElementById('styleKey');
    const customTemplate = document.getElementById('customTemplate');
    const btnChooseDir = document.getElementById('btnChooseDir');
    const btnChooseFiles = document.getElementById('btnChooseFiles');
    const btnClearSources = document.getElementById('btnClearSources');
    const manualPath = document.getElementById('manualPath');
    const btnAddPath = document.getElementById('btnAddPath');
    const btnRefresh = document.getElementById('btnRefresh');
    const btnRename = document.getElementById('btnRename');

    if (seasonMode) seasonMode.addEventListener('change', refreshSeasonInputState);

    // Folder/file selection
    if (btnChooseDir) {
      btnChooseDir.addEventListener('click', async () => {
        btnChooseDir.disabled = true;
        btnChooseDir.textContent = '打开中...';
        try {
          const res = await fetch('/api/choose-folder', { method: 'POST' });
          const data = await res.json();
          if (data.ok) {
            if (data.path) sources.push(data.path);
            renderSources();
            schedulePreview();
          } else {
            if (!(data.message || '').includes('取消')) {
              notify(data.message || '选择失败', 'warn');
            }
          }
        } catch (e) {
          notify('无法打开系统选择器：' + e, 'error');
        } finally {
          btnChooseDir.disabled = false;
          btnChooseDir.textContent = '选择文件夹';
        }
      });
    }

    if (btnChooseFiles) {
      btnChooseFiles.addEventListener('click', async () => {
        btnChooseFiles.disabled = true;
        btnChooseFiles.textContent = '打开中...';
        try {
          const res = await fetch('/api/choose-files', { method: 'POST' });
          const data = await res.json();
          if (data.ok) {
            (data.sources || []).forEach(p => {
              if (p && !sources.includes(p)) sources.push(p);
            });
            renderSources();
            schedulePreview();
          } else {
            if (!(data.message || '').includes('取消')) {
              notify(data.message || '选择失败', 'warn');
            }
          }
        } catch (e) {
          notify('无法打开系统选择器：' + e, 'error');
        } finally {
          btnChooseFiles.disabled = false;
          btnChooseFiles.textContent = '选择文件';
        }
      });
    }

    if (btnAddPath && manualPath) {
      btnAddPath.addEventListener('click', () => {
        const p = (manualPath.value || '').trim();
        if (!p) return;
        if (!sources.includes(p)) sources.push(p);
        manualPath.value = '';
        renderSources();
        schedulePreview();
      });
    }

    if (btnClearSources) {
      btnClearSources.addEventListener('click', () => {
        sources = [];
        renderSources();
        schedulePreview();
      });
    }

    if (btnRefresh) {
      btnRefresh.addEventListener('click', () => refreshPreview());
    }

    if (btnRename) {
      btnRename.addEventListener('click', async () => {
        if (isRenaming) return;
        isRenaming = true;
        if (!confirm('确定执行重命名？')) { isRenaming = false; return; }
        btnRename.disabled = true;
        btnRename.textContent = '执行中...';
        
        try {
          const tasks = [];
          const tbody = document.getElementById('tbody');
          if (tbody) {
            Array.from(tbody.querySelectorAll('tr[data-old]')).forEach(tr => {
              const oldName = tr.getAttribute('data-old');
              const dirPath = tr.getAttribute('data-dir') || '';
              const isSkip = tr.getAttribute('data-op') === 'skip';
              if (isSkip) return;
              const input = tr.querySelector('input[data-role="newname"]');
              const newName = input ? (input.value || '').trim() : '';
              if (!newName || newName === '-' || newName === oldName) return;
              tasks.push({ oldName, newName, op: 'rename', dirPath });
            });
          }
          
          const payload = {
            sources,
            showName: showName ? showName.value.trim() : '',
            seasonNumber: Number(seasonNumber?.value || 1),
            seasonMode: seasonMode?.value || 'auto',
            styleKey: styleKey?.value || '',
            customTemplate: customTemplate?.value || '',
            tasks
          };
          
          const res = await fetch('/api/rename', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
          });
          
          const data = await res.json();
          if (!data.ok) {
            notify(data.message || '执行失败', 'error');
            isRenaming = false;
            btnRename.disabled = false;
            btnRename.textContent = '执行重命名';
            return;
          }
          
          currentJobId = data.jobId;
          
          // Update all non-skipped rows to "pending"
          if (tbody) {
            Array.from(tbody.querySelectorAll('tr[data-old]')).forEach(tr => {
              if (tr.getAttribute('data-op') !== 'skip') {
                const cell = tr.children[3];
                if (cell) cell.innerHTML = '<span class="badge badge-neutral">待处理</span>';
              }
            });
          }
          
          pollJob(currentJobId);
          saveState();
        } catch (e) {
          notify('执行失败：' + e, 'error');
          isRenaming = false;
          btnRename.disabled = false;
          btnRename.textContent = '执行重命名';
        }
      });
    }

    // Save state on input changes
    const saveEvents = ['input', 'change'];
    saveEvents.forEach(ev => {
      seasonNumber?.addEventListener(ev, saveState);
      seasonMode?.addEventListener(ev, saveState);
      styleKey?.addEventListener(ev, saveState);
    });

    // Auto-refresh on blur/change
    const refreshEvents = [
      { el: seasonNumber, events: ['blur'] },
      { el: seasonMode, events: ['change'] },
      { el: styleKey, events: ['change'] },
      { el: customTemplate, events: ['blur', 'change'] },
      { el: showName, events: ['blur', 'change'] }
    ];

    refreshEvents.forEach(({ el, events }) => {
      if (el) {
        events.forEach(event => {
          el.addEventListener(event, () => {
            saveState();
            refreshPreview();
          });
        });
      }
    });

    // Handle resume from URL hash
    const hashParams = window.location.hash.includes('?') 
      ? new URLSearchParams(window.location.hash.split('?')[1])
      : new URLSearchParams();
    const jobId = hashParams.get('job');
    if (jobId) {
      currentJobId = jobId;
      saveState();
      pollJob(currentJobId);
    }

    // Initial preview
    setTimeout(refreshPreview, 100);
  });

})();

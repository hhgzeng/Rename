// Settings page component
(function() {

  function getDebounce() {
    const v = Number(localStorage.getItem('openrename_debounce_ms') || '300');
    return isNaN(v) ? 300 : Math.min(1000, Math.max(100, v));
  }

  function syncPrefsUI() {
    const debounceMs = document.getElementById('debounceMs');
    const debounceVal = document.getElementById('debounceVal');
    const autoResume = document.getElementById('autoResume');
    
    if (debounceMs) debounceMs.value = String(getDebounce());
    if (debounceVal) debounceVal.textContent = String(getDebounce());
    if (autoResume) autoResume.checked = localStorage.getItem('openrename_auto_resume') === '1';
  }

  function getDebounceRange(v) {
    const n = Number(v);
    return isNaN(n) ? 300 : Math.min(1000, Math.max(100, n));
  }

  async function loadStyles() {
    try {
      const res = await fetch('/api/styles');
      const data = await res.json();
      if (!data.ok) return;
      
      const styles = data.styles || [];
      const def = data.default || '';
      const styleSelect = document.getElementById('styleSelect');
      
      if (styleSelect) {
        styleSelect.innerHTML = styles.map(s => `<option value="${s.key}">${s.name}</option>`).join('');
        if (def) styleSelect.value = def;
      }
    } catch (e) {
      notify('加载风格失败：' + e, 'error');
    }
  }

  // Register the settings page route
  router.addRoute('/settings', async () => {
    const container = document.getElementById('pageContainer');
    container.innerHTML = `
      <div class="py-8 px-6">
        <h1 class="text-2xl font-bold mb-6 text-center">设置</h1>

        <div class="max-w-3xl">
          <div class="mb-6">
            <h2 class="text-lg font-semibold text-gray-900">预览与任务</h2>
            <div class="mt-4 space-y-5">
              <div>
                <label class="block text-sm font-medium text-gray-700">预览刷新防抖（毫秒）</label>
                <div class="mt-2 flex items-center gap-3">
                  <input id="debounceMs" type="range" min="100" max="1000" step="50" class="w-full" />
                  <span id="debounceVal" class="w-12 text-right text-sm text-gray-600">300</span>
                </div>
                <p class="text-xs text-gray-500 mt-1">数值越小刷新越频繁，越大越平滑。</p>
              </div>
              <div class="flex items-center gap-2">
                <input id="autoResume" type="checkbox" class="h-4 w-4" />
                <label for="autoResume" class="text-sm text-gray-700">进入页面自动恢复未完成任务</label>
              </div>
            </div>
          </div>

          <div class="mb-6">
            <h2 class="text-lg font-semibold text-gray-900">命名风格</h2>
            <div class="mt-3 flex items-center gap-3">
              <select id="styleSelect" class="rounded-lg border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 h-10 px-3"></select>
              <button id="btnSetDefaultStyle" class="btn focus-ring px-3 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 text-sm">设为默认</button>
              <span id="setDefaultHint" class="text-xs text-gray-500"></span>
            </div>
            <p class="mt-2 text-xs text-gray-500">可在此直接选择默认的重命名风格，无需先到"重命名"页选择。</p>
          </div>

          <div class="border-t pt-6 flex items-center justify-end gap-2">
            <button id="btnSavePrefs" class="btn focus-ring px-4 py-2 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700">保存</button>
          </div>
        </div>

        <footer class="text-center text-xs text-gray-400 mt-8">本地运行，仅在你的电脑上生效</footer>
      </div>
    `;

    // Load initial data
    await loadStyles();
    syncPrefsUI();

    // Event listeners
    const debounceMs = document.getElementById('debounceMs');
    const debounceVal = document.getElementById('debounceVal');
    const autoResume = document.getElementById('autoResume');
    const btnSavePrefs = document.getElementById('btnSavePrefs');
    const btnSetDefaultStyle = document.getElementById('btnSetDefaultStyle');
    const styleSelect = document.getElementById('styleSelect');
    const setDefaultHint = document.getElementById('setDefaultHint');

    if (debounceMs && debounceVal) {
      debounceMs.addEventListener('input', () => {
        debounceVal.textContent = String(debounceMs.value);
      });
    }

    if (btnSavePrefs) {
      btnSavePrefs.addEventListener('click', () => {
        try {
          localStorage.setItem('openrename_debounce_ms', String(getDebounceRange(debounceMs?.value)));
          localStorage.setItem('openrename_auto_resume', autoResume?.checked ? '1' : '0');
          notify('设置已保存', 'success');
        } catch (e) {
          notify('保存失败：' + e, 'error');
        }
      });
    }

    if (btnSetDefaultStyle && styleSelect && setDefaultHint) {
      btnSetDefaultStyle.addEventListener('click', async () => {
        try {
          const key = styleSelect.value || '';
          if (!key) {
            setDefaultHint.textContent = '请选择风格';
            setTimeout(() => setDefaultHint.textContent = '', 2000);
            return;
          }
          
          const res = await fetch('/api/styles', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ default: key })
          });
          const data = await res.json();
          if (!data.ok) {
            setDefaultHint.textContent = data.message || '失败';
            setTimeout(() => setDefaultHint.textContent = '', 2000);
            return;
          }
          
          setDefaultHint.textContent = '已设为默认';
          setTimeout(() => setDefaultHint.textContent = '', 2000);
          notify('已设为默认风格', 'success');
        } catch (e) {
          setDefaultHint.textContent = '失败';
          setTimeout(() => setDefaultHint.textContent = '', 2000);
          notify('设置失败：' + e, 'error');
        }
      });
    }
  });

})();

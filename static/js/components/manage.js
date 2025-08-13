// Manage page component
(function() {

  function renderExts(exts) {
    const extsList = document.getElementById('extsList');
    const extsHelp = document.getElementById('extsHelp');
    
    if (!extsList) return;
    
    const chips = (exts || []).map(e => `
      <div class="flex items-center gap-2 px-2 py-1.5 rounded-lg border text-sm">
        <span class="font-mono">${e}</span>
        <button data-role="edit" data-ext="${e}" class="btn focus-ring px-2 text-xs h-7 rounded bg-gray-100 hover:bg-gray-200">编辑</button>
        <button data-role="del" data-ext="${e}" class="btn focus-ring px-2 text-xs h-7 rounded bg-rose-100 text-rose-700 hover:bg-rose-200">删除</button>
      </div>`).join('');
      
    extsList.innerHTML = chips || '<span class="text-xs text-gray-400">暂无后缀</span>';
    
    const hint = (exts || []).slice(0, 8).join(' / ');
    if (extsHelp) {
      extsHelp.textContent = hint ? `当前可重命名后缀：${hint}` : '当前可重命名后缀：—';
    }

    // Delete handlers
    extsList.querySelectorAll('button[data-role="del"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const ext = btn.getAttribute('data-ext');
        if (!confirm(`删除后缀 ${ext} ？`)) return;
        
        try {
          const res = await fetch('/api/exts', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ext })
          });
          const data = await res.json();
          if (!data.ok) {
            notify(data.message || '删除失败', 'error');
            return;
          }
          renderExts(data.extensions || []);
          notify('删除成功', 'success');
        } catch (e) {
          notify('删除失败：' + e, 'error');
        }
      });
    });

    // Edit handlers
    extsList.querySelectorAll('button[data-role="edit"]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const oldExt = btn.getAttribute('data-ext');
        const newExt = prompt('输入新的后缀（示例：.mp4 或 mp4）', oldExt);
        if (!newExt || newExt.trim() === oldExt) return;
        
        try {
          const res = await fetch('/api/exts', {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ oldExt, newExt })
          });
          const data = await res.json();
          if (!data.ok) {
            notify(data.message || '修改失败', 'error');
            return;
          }
          renderExts(data.extensions || []);
          notify('修改成功', 'success');
        } catch (e) {
          notify('修改失败：' + e, 'error');
        }
      });
    });
  }

  async function loadExts() {
    try {
      const res = await fetch('/api/exts');
      const data = await res.json();
      if (data.ok) {
        renderExts(data.extensions || []);
      }
    } catch (e) {
      notify('加载失败：' + e, 'error');
    }
  }

  // Register the manage page route
  router.addRoute('/manage', async () => {
    const container = document.getElementById('pageContainer');
    container.innerHTML = `
      <div class="py-8 px-6">
        <h1 class="text-2xl font-bold mb-6 text-center">后缀类型管理</h1>

        <div class="">
          <h2 class="text-lg font-semibold text-gray-900">后缀列表</h2>
          <p id="extsHelp" class="mt-2 text-sm text-gray-600">当前可重命名后缀：</p>
          <div id="extsList" class="mt-3 flex flex-wrap gap-2"></div>

          <div class="mt-6 grid grid-cols-1 md:grid-cols-2 gap-4">
            <div class="flex items-center gap-2">
              <input id="newExtInput" type="text" placeholder=".mp4 或 mp4" class="w-48 rounded-lg border-gray-300 shadow-sm focus:border-indigo-500 focus:ring-indigo-500 h-11 px-3" />
              <button id="btnAddExt" class="btn focus-ring px-4 h-11 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700">添加</button>
            </div>
            <div class="text-xs text-gray-500">规则：仅允许字母数字；可省略点；长度 1-10。</div>
          </div>
        </div>

        <footer class="text-center text-xs text-gray-400 mt-8">本地运行，仅在你的电脑上生效</footer>
      </div>
    `;

    // Load initial data
    await loadExts();

    // Event listeners
    const btnAddExt = document.getElementById('btnAddExt');
    const newExtInput = document.getElementById('newExtInput');

    if (btnAddExt && newExtInput) {
      btnAddExt.addEventListener('click', async () => {
        const value = (newExtInput.value || '').trim();
        if (!value) return;
        
        try {
          const res = await fetch('/api/exts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ext: value })
          });
          const data = await res.json();
          if (!data.ok) {
            notify(data.message || '添加失败', 'error');
            return;
          }
          renderExts(data.extensions || []);
          newExtInput.value = '';
          notify('添加成功', 'success');
        } catch (e) {
          notify('添加失败：' + e, 'error');
        }
      });

      // Allow Enter key to add
      newExtInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
          btnAddExt.click();
        }
      });
    }
  });

})();

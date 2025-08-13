// History page component
(function() {

  function fmt(ts) {
    if (!ts) return '-';
    const d = new Date(ts * 1000);
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }

  async function loadHistory() {
    try {
      const res = await fetch('/api/history');
      const data = await res.json();
      if (!data.ok) {
        notify('加载历史失败', 'error');
        return;
      }

      const arr = data.items || [];
      const list = document.getElementById('historyList');
      if (!list) return;

      if (arr.length === 0) {
        list.innerHTML = '<div class="p-6 text-center text-gray-400">暂无历史任务</div>';
        return;
      }

      const html = arr.map(it => {
        const c = it.counts || {};
        const done = c.done || 0, proc = c.processing || 0, pend = c.pending || 0, err = c.error || 0, total = c.total || 0;
        const percent = total ? Math.round(done * 100 / total) : 0;
        
        return `<div class="p-4">
          <div class="flex items-center justify-between">
            <div>
              <div class="text-sm text-gray-600">任务ID：<span class="font-mono">${it.jobId}</span></div>
              <div class="text-sm text-gray-600">目录：<span class="font-mono" title="${it.folderPath || ''}">${(it.folderPath || '—')}</span></div>
              <div class="text-xs text-gray-500">开始：${fmt(it.createdAt)}；结束：${fmt(it.finishedAt)}</div>
            </div>
            <div class="flex items-center gap-2">
              <button data-role="replay" data-id="${it.jobId}" class="px-3 py-1.5 text-sm rounded bg-indigo-600 text-white hover:bg-indigo-700">重放</button>
              <button data-role="delete" data-id="${it.jobId}" class="px-3 py-1.5 text-sm rounded bg-gray-100 hover:bg-gray-200">删除</button>
            </div>
          </div>
          <div class="mt-3">
            <div class="h-2 w-full bg-gray-100 rounded overflow-hidden flex">
              <div class="bg-emerald-500" style="width:${percent}%"></div>
            </div>
            <div class="mt-1 text-xs text-gray-600">完成 ${done} / 共 ${total}，处理中 ${proc}，待处理 ${pend}，错误 ${err}</div>
          </div>
        </div>`;
      }).join('');

      list.innerHTML = html;

      // Attach event listeners
      list.querySelectorAll('[data-role="delete"]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          if (!id) return;
          
          if (!confirm('确定删除这个历史任务？')) return;
          
          try {
            const r = await fetch(`/api/history/${id}`, { method: 'DELETE' });
            const j = await r.json();
            if (j.ok) {
              notify('删除成功', 'success');
              loadHistory(); // Reload
            } else {
              notify(j.message || '删除失败', 'error');
            }
          } catch (e) {
            notify('删除失败：' + e, 'error');
          }
        });
      });

      list.querySelectorAll('[data-role="replay"]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const id = btn.getAttribute('data-id');
          if (!id) return;
          
          try {
            const r = await fetch(`/api/history/${id}/replay`, { method: 'POST' });
            const j = await r.json();
            if (j.ok) {
              notify('正在重放任务...', 'success');
              // Navigate to rename page with job ID
              window.location.hash = `#/rename?job=${encodeURIComponent(j.jobId)}`;
            } else {
              notify(j.message || '重放失败', 'error');
            }
          } catch (e) {
            notify('重放失败：' + e, 'error');
          }
        });
      });

    } catch (e) {
      notify('加载历史失败：' + e, 'error');
    }
  }

  // Register the history page route
  router.addRoute('/history', async () => {
    const container = document.getElementById('pageContainer');
    container.innerHTML = `
      <div class="py-8 px-6">
        <h1 class="text-2xl font-bold mb-6 text-center">历史任务</h1>
        <div class="flex items-center justify-between mb-4">
          <div class="text-sm text-gray-600">显示最近 50 个任务</div>
          <button id="btnRefreshHistory" class="btn focus-ring px-3 py-1.5 text-sm rounded bg-gray-100 hover:bg-gray-200">刷新</button>
        </div>
        <div id="historyList" class="bg-white rounded-xl shadow-sm divide-y">
          <div class="p-6 text-center text-gray-400">加载中...</div>
        </div>
      </div>
    `;

    // Load initial data
    await loadHistory();

    // Event listeners
    const btnRefreshHistory = document.getElementById('btnRefreshHistory');
    if (btnRefreshHistory) {
      btnRefreshHistory.addEventListener('click', () => {
        loadHistory();
        notify('正在刷新...', 'info', 1000);
      });
    }
  });

})();

/* Pinned folders for the /doc tools (File System Access API: desktop Chrome / Edge only).
   Pins.mount(box, {key, exts, onFile(file, handle)}) fills `box` with the page's pinned folders.
   Folder handles live in IndexedDB "doc-pins"; the browser asks again for permission after a restart,
   and a folder that was moved or deleted is just reported as gone. */
(function () {
  const supported = 'showDirectoryPicker' in window;
  const db = () => new Promise((ok, no) => {
    const r = indexedDB.open('doc-pins', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('dirs', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
  async function tx(mode, fn) {
    const d = await db();
    return new Promise((ok, no) => {
      const t = d.transaction('dirs', mode), q = fn(t.objectStore('dirs'));
      t.oncomplete = () => { d.close(); ok(q && q.result) }; t.onerror = () => no(t.error);
    });
  }
  const css = `.pins{margin-top:14px}.pins h3{font-size:16px;margin:0 0 6px;display:flex;align-items:center;gap:8px}
.pins h3 button{margin-left:auto}
.pins .pn{font-size:13px;color:var(--mut);margin:0 0 8px}
.pins ul{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.pins li.dir{background:var(--pan);border:1px solid var(--line);border-radius:12px;overflow:hidden}
.pins .dh{display:flex;align-items:center;gap:8px;padding:8px 10px}
.pins .dh .dn{flex:1;min-width:0;text-align:left;background:none;border:0;font:inherit;color:inherit;cursor:pointer;padding:4px 0;display:flex;gap:8px;align-items:center}
.pins .dh .dn b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pins .dh .dn svg{flex:none;width:20px;height:20px}
.pins .px{flex:none;width:36px;height:36px;border:0;border-radius:10px;background:none;color:var(--mut);font-size:15px;cursor:pointer}
.pins .fl{border-top:1px solid var(--line);max-height:46vh;overflow:auto}
.pins .fl button{display:flex;width:100%;gap:10px;align-items:baseline;text-align:left;background:none;border:0;border-bottom:1px solid var(--line);font:inherit;font-size:14px;color:inherit;padding:9px 12px;cursor:pointer}
.pins .fl button:last-child{border-bottom:0}.pins .fl button:hover{background:var(--bg)}
.pins .fl button span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pins .fl button small{flex:none;color:var(--mut);font-size:12px}
.pins .fl p{margin:0;padding:10px 12px;font-size:13px;color:var(--mut)}
.pins .pb{font:inherit;font-size:13px;color:inherit;background:var(--bg);border:1px solid var(--line);border-radius:999px;padding:5px 12px;cursor:pointer}`;
  let styled = false;
  const FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true"><path d="M3 7.5A2 2 0 0 1 5 5.5h4l2 2h8a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
  const size = b => b < 1048576 ? Math.max(1, Math.round(b / 1024)) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
  const day = t => { const d = new Date(t); return `${d.getMonth() + 1}/${d.getDate()}` };

  async function allowed(h) {
    try {
      if ((await h.queryPermission({ mode: 'read' })) === 'granted') return true;
      return (await h.requestPermission({ mode: 'read' })) === 'granted';
    } catch (_) { return false }
  }
  async function list(h, exts, depth = 0, prefix = '') {
    const out = [];
    for await (const e of h.values()) {
      if (e.kind === 'file') {
        const x = (e.name.split('.').pop() || '').toLowerCase();
        if (exts.includes(x)) { try { const f = await e.getFile(); out.push({ e, f, path: prefix + e.name }) } catch (_) {} }
      } else if (depth < 1 && !e.name.startsWith('.')) out.push(...await list(e, exts, depth + 1, prefix + e.name + '/'));
      if (out.length > 400) break;
    }
    return out;
  }

  function mount(box, o) {
    if (!supported || !box) return;
    if (!styled) { styled = true; const s = document.createElement('style'); s.textContent = css; document.head.append(s) }
    box.classList.add('pins');
    box.innerHTML = `<h3>固定的文件夹<button type="button" class="pb">＋ 固定文件夹</button></h3><p class="pn">在这台电脑的浏览器里记住文件夹，下次点一下就能看到里面的档案（包括下一层文件夹）。</p><ul></ul>`;
    const ul = box.querySelector('ul');
    box.querySelector('.pb').onclick = async () => {
      let h; try { h = await showDirectoryPicker({ id: 'doc-' + o.key, mode: 'read' }) } catch (_) { return }
      const all = await tx('readonly', s => s.getAll());
      for (const r of all) if (r.key === o.key && await r.handle.isSameEntry(h).catch(() => false)) { render(r.id); return }
      const id = 'p' + Date.now().toString(36);
      await tx('readwrite', s => s.put({ id, key: o.key, name: h.name, handle: h, t: Date.now() }));
      render(id);
    };
    async function render(openId) {
      let all = []; try { all = (await tx('readonly', s => s.getAll())).filter(r => r.key === o.key) } catch (_) {}
      all.sort((a, b) => a.t - b.t); ul.textContent = '';
      box.querySelector('.pn').hidden = !!all.length;
      for (const r of all) {
        const li = document.createElement('li'); li.className = 'dir';
        li.innerHTML = `<div class="dh"><button type="button" class="dn">${FOLDER}<b></b></button><button type="button" class="px" aria-label="取消固定">✕</button></div><div class="fl" hidden></div>`;
        li.querySelector('b').textContent = r.name;
        const fl = li.querySelector('.fl');
        const show = async () => {
          if (!fl.hidden) { fl.hidden = true; return }
          fl.hidden = false; fl.innerHTML = '<p>读取中…</p>';
          if (!await allowed(r.handle)) { fl.innerHTML = '<p>浏览器没有给读取权限，再点一次文件夹名称试试。</p>'; return }
          let files;
          try { files = await list(r.handle, o.exts) } catch (_) { fl.innerHTML = '<p>找不到这个文件夹了（可能被移动或删除）。可以取消固定再重新选。</p>'; return }
          files.sort((a, b) => b.f.lastModified - a.f.lastModified);
          fl.textContent = '';
          if (!files.length) { fl.innerHTML = '<p>里面没有能打开的档案。</p>'; return }
          for (const x of files.slice(0, 200)) {
            const b = document.createElement('button'); b.type = 'button';
            b.innerHTML = '<span></span><small></small>';
            b.firstChild.textContent = x.path; b.lastChild.textContent = size(x.f.size) + ' · ' + day(x.f.lastModified);
            b.onclick = async () => { let f = x.f; try { f = await x.e.getFile() } catch (_) {} o.onFile(f, x.e) };
            fl.append(b);
          }
        };
        li.querySelector('.dn').onclick = show;
        li.querySelector('.px').onclick = async () => { if (!confirm('取消固定「' + r.name + '」？文件夹本身不会被删。')) return; await tx('readwrite', s => s.delete(r.id)); render() };
        ul.append(li);
        if (r.id === openId) show();
      }
    }
    render();
  }
  window.Pins = { supported, mount };
})();

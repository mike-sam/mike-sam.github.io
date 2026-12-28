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

  /* 存到: a row of folders in a save dialog. The list is every pinned folder of all the tools (each folder once); the last choice is remembered per tool.
     const s = Pins.saver(box, {key, other: '下载', onchange}) → s.cur() (null = the ordinary way), s.allow() first, straight from the tap, then s.save(files);
     or s.go(files, button, each), which does both and says the result in the row itself. s.label() = words for the save button, '' = its own.
     Nothing is ever overwritten: when a name is taken all files of that save get the same (2), (3)…, with `each` every file its own. */
  const css2 = `.pto .pto-pl{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.pto .pto-ln{width:1px;height:24px;background:var(--line)}.pto .pto-pt{font-size:14px;color:var(--mut)}
.pto .pto-pc{display:inline-flex;align-items:center;gap:6px;max-width:100%;min-height:40px;font:inherit;font-size:14px;color:inherit;background:none;border:1px solid var(--line);border-radius:999px;padding:0 14px;cursor:pointer}
.pto .pto-pc span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:190px}.pto svg{flex:none;width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
.pto .pto-pc[aria-checked=true]{background:var(--ink);color:var(--pan);border-color:var(--ink)}
.pto .pto-pn{display:flex;align-items:center;gap:8px;margin:6px 0 0;font-size:12px;line-height:1.45;color:var(--mut)}.pto .pto-pn[hidden]{display:none}.pto .pto-pn>span{flex:1;min-width:0;overflow-wrap:anywhere}
.pto .pto-pd{flex:none;width:40px;height:40px;display:grid;place-items:center;padding:0;border:0;background:none;color:light-dark(#b3261e,#ef7a6d);cursor:pointer}`;
  // the ordinary way is no folder: its own icon (share on phones, download on computers) and a thin line before the folders
  const SHARE = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="18" cy="5.5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="18.5" r="2.6"/><path d="M8.3 10.8l7.4-4.1M8.3 13.2l7.4 4.1"/></svg>',
    DOWN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19.5h14"/></svg>';
  const BIN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>';
  let styled2 = false;
  const same = (a, b) => a.isSameEntry(b).catch(() => false);
  async function folders() { // one row per real folder; `ids` = all its records
    const out = [];
    for (const r of (await tx('readonly', s => s.getAll())).sort((a, b) => a.t - b.t)) {
      let hit = null; for (const q of out) if (await same(q.handle, r.handle)) { hit = q; break }
      if (hit) hit.ids.push(r.id); else out.push({ ...r, ids: [r.id] });
    }
    return out;
  }
  const taken = async (h, n) => { try { await h.getFileHandle(n); return true } catch (e) { if (e.name === 'NotFoundError') return false; if (e.name === 'TypeMismatchError') return true; throw e } };
  const numbered = (n, k) => k < 2 ? n : n.replace(/(\.[^.]+)?$/, x => ` (${k})` + x);
  async function names(h, files, each) {
    const used = new Set(), out = [];
    for (const f of files) { let k = 1, n; do n = numbered(f.name, k++); while (used.has(n.toLowerCase()) || (each && await taken(h, n))); used.add(n.toLowerCase()); out.push(n) } // two of the same name in one go too
    if (each) return out;
    for (let k = 1; ; k++) { let hit = false; for (const n of out) if (await taken(h, numbered(n, k))) { hit = true; break } if (!hit) return out.map(n => numbered(n, k)) }
  }
  async function writeAll(h, files, each) {
    for await (const _ of h.keys()) break; // a folder that is gone says so here, not as "name is free"
    const N = await names(h, files, each), made = [];
    try {
      for (const [i, f] of files.entries()) {
        const n = N[i], fh = await h.getFileHandle(n, { create: true }); made.push(fh.name || n);
        const w = await fh.createWritable(); try { await w.write(f); await w.close() } catch (e) { try { await w.abort() } catch (_) {} throw e }
        if ((await fh.getFile()).size !== f.size) throw new Error('short');
      }
    } catch (e) { for (const n of made) try { await h.removeEntry(n) } catch (_) {} throw e } // only the ones just made
    return made;
  }
  function whyNot() { // one line in place of the row, so nobody has to wonder where it is
    const ua = navigator.userAgent;
    if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return '存到指定文件夹：iPhone / iPad 不支持。储存时在分享选单里选「储存到文件」，就可以选文件夹。';
    if (navigator.brave) return '存到指定文件夹：Brave 默认关闭。可以改用 Chrome，或到 brave://flags 打开「File System Access API」。';
    return '存到指定文件夹：这个浏览器不支持，请用新版的 Chrome 或 Edge。';
  }
  function saver(box, o) {
    let L = [], id = '', bad = '';
    const K = 'doc-saveto-' + o.key, cur = () => L.find(r => r.ids.includes(id)) || null, keep = () => { try { localStorage.setItem(K, id) } catch (_) {} };
    const api = { cur, refresh: async () => {}, allow: async () => false, save: async () => [], label: () => { const c = cur(); return c ? '存到「' + (c.name.length > 12 ? c.name.slice(0, 11) + '…' : c.name) + '」' : '' }, go: async () => false };
    if (!box) return api;
    if (!supported) { const p = document.createElement('small'); p.style.cssText = 'display:block;font-size:12px;line-height:1.45;color:var(--mut)'; p.textContent = whyNot(); box.replaceChildren(p); return api }
    try { id = localStorage.getItem(K) || '' } catch (_) {}
    if (!styled2) { styled2 = true; const s = document.createElement('style'); s.textContent = css2; document.head.append(s) }
    box.classList.add('pto');
    function draw() {
      const c = cur(); box.innerHTML = '<div class="pto-pl" role="radiogroup" aria-label="存到"><span class="pto-pt">存到</span></div><div class="pto-pn"><span></span></div>';
      const row = box.firstChild, note = box.lastChild, chip = (html, on, fn) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'pto-pc'; b.innerHTML = html; if (on !== null) { b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', on) } b.onclick = fn; row.append(b); return b };
      chip((o.other === '分享' ? SHARE : DOWN) + '<span></span>', !c, () => set('')).lastChild.textContent = o.other;
      row.insertAdjacentHTML('beforeend', '<i class="pto-ln"></i>');
      for (const r of L) chip(FOLDER + '<span></span>', r === c, () => set(r.id)).lastChild.textContent = r.name;
      chip('<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg><span>选文件夹</span>', null, add);
      note.firstChild.textContent = bad || (c ? '直接存进「' + c.name + '」。有同名的会自动加 (2)，不会盖掉旧档。' : L.length ? (o.other === '分享' ? '打开手机的分享窗口，自己选传给谁或存哪里。' : '跟平常一样下载，存到浏览器的下载文件夹。') : '选一次就会记住。「下载」「桌面」这些文件夹本身不能选，请选里面的一个文件夹。');
      note.hidden = !note.firstChild.textContent;
      if (c) { const b = document.createElement('button'); b.type = 'button'; b.className = 'pto-pd'; b.innerHTML = BIN; b.title = '从清单拿掉'; b.setAttribute('aria-label', '从清单拿掉「' + c.name + '」'); b.onclick = () => drop(c); note.append(b) }
      if (o.onchange) o.onchange(c);
    }
    function set(v) { id = v; bad = ''; keep(); draw() }
    async function add() {
      let h; try { h = await showDirectoryPicker({ id: 'doc-save', mode: 'readwrite' }) } catch (e) { if (e.name !== 'AbortError') { bad = '这个浏览器打不开选文件夹的窗口，请用「' + o.other + '」。'; draw() } return }
      for (const r of L) if (await same(r.handle, h)) return set(r.id);
      const n = 'p' + Date.now().toString(36), r = { id: n, key: o.key, name: h.name, handle: h, t: Date.now() };
      try { await tx('readwrite', s => s.put(r)) } catch (_) {} // not remembered then, but good for now
      L.push({ ...r, ids: [n] }); set(n);
    }
    async function drop(c) {
      if (!confirm('把「' + c.name + '」从清单拿掉？文件夹和里面的档案都不会删。')) return;
      await tx('readwrite', s => { for (const i of c.ids) s.delete(i) }); L = L.filter(r => r !== c); set('');
    }
    api.refresh = async () => { try { id = localStorage.getItem(K) || '' } catch (_) {} try { L = await folders() } catch (_) {} bad = ''; draw() };
    api.allow = async () => { const c = cur(); if (!c) return false; try { const m = { mode: 'readwrite' }; return (await c.handle.queryPermission(m)) === 'granted' || (await c.handle.requestPermission(m)) === 'granted' } catch (_) { return false } };
    api.save = async (files, each) => { const c = cur(); try { return await writeAll(c.handle, files, each) } catch (e) { console.error(e);
      throw new Error(e.name === 'NotFoundError' ? '找不到「' + c.name + '」了，可能被移动或删除，请重新选文件夹。' : e.name === 'NotAllowedError' ? '浏览器没有给「' + c.name + '」的写入权限。' : e.name === 'QuotaExceededError' ? '空间不够，存不进「' + c.name + '」。' : '存不进「' + c.name + '」，请换一个文件夹或用「' + o.other + '」。') } };
    const say = t => { bad = t; draw() };
    api.deny = () => say('浏览器没有给「' + cur().name + '」的写入权限，再按一次并选「允许」。');
    api.go = async (files, btn, each) => { // true = saved
      const c = cur(); if (!c || api.busy) return false; api.busy = true; if (btn) btn.disabled = true;
      try { if (!await api.allow()) { api.deny(); return false }
        const n = await api.save(files, each); say('✓ 已存到「' + c.name + '」：' + (n.length > 4 ? n.slice(0, 3).join('、') + '… 共 ' + n.length + ' 个' : n.join('、'))); if (window.stat) window.stat('save folder', { tool: o.key }); return true
      } catch (e) { say(e.message); return false } finally { api.busy = false; if (btn) btn.disabled = false }
    };
    draw(); api.refresh(); return api;
  }
  window.Pins = { supported, mount, saver };
})();

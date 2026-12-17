/* Navbar for /other/ tools. The list comes from /other/nav.json, which the
   Pages workflow builds from each page's <title> and URL. */
(() => {
  if (window.__msnav) return;
  window.__msnav = 1;
  const norm = u => u.replace(/index\.html$/, '').replace(/\/+$/, '/');
  const here = norm(location.pathname);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  /* Remember what was typed into each tool, per page, in localStorage. Fields need an id; a page opts out with
     <meta name="remember" content="off">, a field with data-noremember. Values in the URL (share links) win. */
  const RK = 'remember:' + here;
  /* Light / dark: follows the system unless picked here (localStorage "theme"); picking the system's own mode clears it.
     Pages style themselves with light-dark(), which follows the root's color-scheme. */
  const TK = 'theme';
  const sysDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = () => { const t = localStorage.getItem(TK); return t ? t === 'dark' : sysDark(); };
  const applyTheme = () => { document.documentElement.style.colorScheme = localStorage.getItem(TK) || ''; };
  try { applyTheme(); } catch (_) {}
  // /doc/ tools keep their own state and have their own reset, so there the navbar only navigates
  const DOC = here.startsWith('/doc/');
  const off = DOC || document.querySelector('meta[name=remember][content=off]');
  const fieldsToKeep = () => [...document.querySelectorAll('input[id],select[id],textarea[id]')].filter(el =>
    !el.readOnly && !el.disabled && !el.closest('[data-noremember]') && !el.hasAttribute('data-noremember') &&
    !/^(file|password|hidden|button|submit|reset)$/i.test(el.type || ''));
  let saved = null, cleared = false;
  /* Share links: every field with an id (hidden ones too, pages keep their modes there) goes into the URL;
     a page with more state sets window.shareState = {get() -> object, set(object)}, carried as ?s=<base64url JSON>. */
  const fieldsToShare = () => [...document.querySelectorAll('input[id],select[id],textarea[id]')].filter(el =>
    !el.closest('[data-noremember]') && !el.hasAttribute('data-noremember') && !/^(file|password|button|submit|reset)$/i.test(el.type || ''));
  const b64e = o => btoa(unescape(encodeURIComponent(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const b64d = s => JSON.parse(decodeURIComponent(escape(atob(s.replace(/-/g, '+').replace(/_/g, '/')))));
  {
    const q = new URLSearchParams(location.search);
    for (const el of fieldsToShare()) {
      if (!q.has(el.id)) continue;
      const v = q.get(el.id);
      if (el.type === 'checkbox' || el.type === 'radio') el.checked = v === '1' || v === 'true'; else el.value = v;
      el.dispatchEvent(new Event('input', {bubbles: true}));
      el.dispatchEvent(new Event('change', {bubbles: true}));
    }
    if (q.has('s') && window.shareState) try { window.shareState.set(b64d(q.get('s'))); } catch (_) {}
  }
  if (!off) {
    try { saved = JSON.parse(localStorage.getItem(RK)); } catch (_) {}
    const fromUrl = new URLSearchParams(location.search);
    if (saved && typeof saved === 'object') {
      for (const el of fieldsToKeep()) {
        if (!(el.id in saved) || fromUrl.has(el.id)) continue;
        const v = saved[el.id];
        if (el.type === 'checkbox' || el.type === 'radio') { if (el.checked === !!v) continue; el.checked = !!v; }
        else { if (el.value === String(v)) continue; el.value = v; }
        el.dispatchEvent(new Event('input', {bubbles: true}));
        el.dispatchEvent(new Event('change', {bubbles: true}));
      }
    }
    let t = 0;
    const save = () => { clearTimeout(t); t = setTimeout(() => {
      if (cleared) return;
      const o = {};
      for (const el of fieldsToKeep()) o[el.id] = el.type === 'checkbox' || el.type === 'radio' ? el.checked : el.value;
      try { localStorage.setItem(RK, JSON.stringify(o)); } catch (_) {}
    }, 300); };
    document.addEventListener('input', save, true);
    document.addEventListener('change', save, true);
  }

  const css = `
.msnav{position:sticky;top:0;z-index:30;transition:transform .25s,box-shadow .25s;flex:none;display:flex;align-items:center;gap:4px;box-sizing:border-box;width:auto;height:44px;padding:0 6px 0 4px;
  padding-left:max(4px,env(safe-area-inset-left));padding-right:max(6px,env(safe-area-inset-right));
  background:#1c1a18;color:#ece8e2;font:14px/1.2 -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif;
  -webkit-text-size-adjust:100%;text-align:left;letter-spacing:normal}
.msnav *{box-sizing:border-box}
.msnav.msnav-up{transform:translateY(-110%)}
.msnav.msnav-stuck{box-shadow:0 4px 14px rgba(0,0,0,.35)}
.msnav a{flex:none;min-width:auto;color:inherit;text-decoration:none;display:inline-flex;align-items:center;white-space:nowrap;min-height:34px;padding:0 12px;border-radius:999px;touch-action:manipulation}
.msnav a:hover{background:rgba(255,255,255,.1)}
.msnav a:focus-visible{outline:2px solid #e8674f;outline-offset:1px}
.msnav a[aria-current=page]{background:#c8371e;color:#fff;font-weight:600}
.msnav-home{flex:none;width:38px;height:34px;display:inline-flex;align-items:center;justify-content:center;padding:0;border:0;border-radius:999px;background:none;color:inherit;font:inherit;font-size:18px;cursor:pointer;touch-action:manipulation}
.msnav-home:hover,.msnav-home[aria-expanded=true]{background:rgba(255,255,255,.12)}
.msnav-home:focus-visible{outline:2px solid #e8674f;outline-offset:1px}
.msnav-m{position:absolute;left:max(4px,env(safe-area-inset-left));top:calc(100% + 4px);min-width:220px;max-width:calc(100vw - 8px);max-height:calc(100vh - 60px);overflow:auto;
  display:grid;gap:2px;padding:6px;border-radius:12px;background:#1c1a18;box-shadow:0 10px 30px rgba(0,0,0,.45);border:1px solid rgba(255,255,255,.12)}
.msnav-m[hidden]{display:none}
.msnav-m a{border-radius:8px;min-height:40px}
.msnav-m hr{border:0;border-top:1px solid rgba(255,255,255,.12);margin:4px 2px}
.msnav-s{flex:1;min-width:0;display:flex;gap:2px;overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:none;-webkit-overflow-scrolling:touch;
  -webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 24px),transparent);mask-image:linear-gradient(90deg,#000 calc(100% - 24px),transparent);padding-right:20px}
.msnav-s::-webkit-scrollbar{display:none}
.msnav-th{flex:none;width:36px;height:34px;border:0;border-radius:999px;background:none;font-size:17px;line-height:1;cursor:pointer;padding:0}
.msnav-th:hover{background:rgba(255,255,255,.12)}
.msnav-rs{flex:none;border:0;background:none;color:inherit;opacity:.7;font:inherit;font-size:13px;min-height:34px;padding:0 8px;border-radius:999px;cursor:pointer;white-space:nowrap}
.msnav-rs:hover{opacity:1;background:rgba(255,255,255,.1)}
.msnav-sh{position:fixed;z-index:35;right:max(14px,env(safe-area-inset-right));bottom:calc(14px + env(safe-area-inset-bottom));display:inline-flex;align-items:center;gap:6px;
  height:44px;padding:0 16px;border:0;border-radius:999px;background:#c8371e;color:#fff;font:600 15px/1 -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif;
  box-shadow:0 6px 20px rgba(0,0,0,.3);cursor:pointer;touch-action:manipulation}
.msnav-sh svg{width:18px;height:18px}
.msnav-sh{transition:opacity .6s,transform .6s}
.msnav-sh.idle{opacity:0;transform:translateY(10px);pointer-events:none}
.msnav-sh:focus-visible{outline:3px solid #fff;outline-offset:2px}
.msnav-tt{position:fixed;z-index:36;left:50%;bottom:calc(68px + env(safe-area-inset-bottom));transform:translateX(-50%);max-width:calc(100vw - 24px);padding:9px 14px;border-radius:10px;
  background:#1c1a18;color:#ece8e2;font:14px/1.4 -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.35);transition:opacity .25s}
.msnav-tt[hidden]{display:block;opacity:0;pointer-events:none}
.msnav-i{display:inline-grid;place-items:center;width:22px;height:22px;margin-left:6px;padding:0;border:1.5px solid currentColor;border-radius:50%;background:none;color:#c8371e;
  font:italic 700 13px/1 Georgia,serif;cursor:pointer;vertical-align:middle;opacity:.9;touch-action:manipulation}
.msnav-i:hover{opacity:1}
.msnav-bk{position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;justify-content:center}
.msnav-sheet{width:min(640px,100%);max-height:min(80vh,720px);overflow:auto;background:light-dark(#fff,#24211e);color:light-dark(#151412,#ece8e2);border-radius:16px 16px 0 0;
  padding:16px 18px calc(18px + env(safe-area-inset-bottom));box-shadow:0 -8px 30px rgba(0,0,0,.35);font:14px/1.75 -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif}
@media(min-width:700px){.msnav-bk{align-items:center}.msnav-sheet{border-radius:16px}}
.msnav-sheet h3{margin:0 0 8px;font-size:17px;display:flex;align-items:center;gap:8px}
.msnav-sheet h3 button{margin-left:auto;width:36px;height:36px;border:0;border-radius:10px;background:none;color:inherit;font-size:18px;cursor:pointer}
.msnav-sheet ul{padding-left:1.2em;margin:0 0 8px}.msnav-sheet p{margin:0 0 8px}
@media print{.msnav,.msnav-sh,.msnav-tt{display:none}}`;

  fetch(DOC ? '/doc/index.json' : '/other/nav.json', {cache: 'no-cache'}).then(r => r.ok ? r.json() : []).then(list => {
    if (!Array.isArray(list)) return;
    const st = document.createElement('style');
    st.textContent = css;
    document.head.append(st);

    const nav = document.createElement('nav');
    nav.className = 'msnav';
    nav.setAttribute('aria-label', '工具');
    const isHub = here === '/other/';
    const item = p => `<a href="${esc(p.url)}"${norm(p.url) === here ? ' aria-current="page"' : ''}>${esc(p.title)}</a>`;
    nav.innerHTML = `<button class="msnav-home" type="button" title="工具菜单" aria-label="工具菜单" aria-expanded="false" aria-controls="msnav-m">☰</button>`
      + `<div class="msnav-m" id="msnav-m" hidden>${DOC
          ? `<a href="/doc/"${here === '/doc/' ? ' aria-current="page"' : ''}>全部文件工具</a><a href="/other/">速算 →</a><a href="/tools/">小工具 →</a>`
          : `<a href="/other/"${isHub ? ' aria-current="page"' : ''}>速算清单</a><a href="/doc/">文件工具 →</a><a href="/tools/">小工具 →</a>`}<hr>${list.map(item).join('')}</div>`
      + `<div class="msnav-s">${list.map(p => `<a href="${esc(p.url)}"${norm(p.url) === here ? ' aria-current="page"' : ''}>${esc(p.title)}</a>`).join('')}</div>`
      + '<button class="msnav-th" type="button"></button>'
      + (!off && fieldsToKeep().length ? '<button class="msnav-rs" type="button" title="清除这页记住的输入，回到预设值">↺ 重填</button>' : '');

    // full-bleed: cancel the page's own body margin
    const bs = getComputedStyle(document.body);
    const [mt, mr, ml] = [bs.marginTop, bs.marginRight, bs.marginLeft].map(parseFloat);
    if (mt || mr || ml) nav.style.margin = `${-mt}px ${-mr}px ${mt}px ${-ml}px`;
    document.body.prepend(nav);

    const btn = nav.querySelector('.msnav-home'), menu = nav.querySelector('.msnav-m');
    const show = on => { menu.hidden = !on; btn.setAttribute('aria-expanded', on); };
    btn.onclick = () => show(menu.hidden);
    document.addEventListener('pointerdown', e => { if (!menu.hidden && !nav.contains(e.target)) show(false); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && !menu.hidden) { show(false); btn.focus(); } });

    const th = nav.querySelector('.msnav-th');
    const showTheme = () => { const d = isDark(); th.textContent = d ? '🌞' : '🌛'; th.title = th.ariaLabel = d ? '换成浅色' : '换成深色'; };
    th.onclick = () => {
      const next = isDark() ? 'light' : 'dark';
      try { if ((next === 'dark') === sysDark()) localStorage.removeItem(TK); else localStorage.setItem(TK, next); } catch (_) {}
      applyTheme(); showTheme(); dispatchEvent(new Event('themechange'));
    };
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', showTheme);
    showTheme();

    const rs = nav.querySelector('.msnav-rs');
    if (rs) rs.onclick = () => {
      if (!confirm('清除这页记住的输入，回到预设值？')) return;
      try { localStorage.removeItem(RK); } catch (_) {}
      dispatchEvent(new Event('remember-reset')); // pages that keep more than plain fields clear theirs too
      cleared = true; location.reload();
    };

    // ⓘ buttons: <button class="msnav-i" data-info="id" data-title="…"> opens the hidden element #id in a sheet
    document.addEventListener('click', ev => {
      const b = ev.target.closest('[data-info]'); if (!b) return;
      ev.preventDefault();
      const src = document.getElementById(b.dataset.info); if (!src) return;
      const bk = document.createElement('div'); bk.className = 'msnav-bk';
      bk.innerHTML = `<div class="msnav-sheet" role="dialog" aria-modal="true"><h3><span></span><button type="button" aria-label="关闭">✕</button></h3></div>`;
      bk.querySelector('h3 span').textContent = b.dataset.title || b.getAttribute('aria-label') || '说明';
      const body = document.createElement('div'); body.innerHTML = src.innerHTML; bk.firstChild.append(body);
      const close = () => { bk.remove(); document.removeEventListener('keydown', esc); b.focus(); };
      const esc = e => { if (e.key === 'Escape') close(); };
      bk.addEventListener('click', e => { if (e.target === bk || e.target.closest('h3 button')) close(); });
      document.addEventListener('keydown', esc);
      document.body.append(bk); bk.querySelector('h3 button').focus();
    });

    // floating 分享 button: a link that opens this page with the same inputs
    if (!DOC && fieldsToShare().length && !document.querySelector('meta[name=share][content=off]')) {
      const sh = document.createElement('button');
      sh.type = 'button'; sh.className = 'msnav-sh'; sh.title = '分享这页和填好的数字';
      sh.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 14a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.5 1.5"/><path d="M14 10a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.5-1.5"/></svg>分享';
      const tt = document.createElement('div'); tt.className = 'msnav-tt'; tt.hidden = true; tt.setAttribute('role', 'status');
      document.body.append(sh, tt);
      // room at the bottom so the button never sits on the last lines
      const pb = parseFloat(getComputedStyle(document.body).paddingBottom) || 0;
      if (pb < 72) document.body.style.paddingBottom = '72px';
      // shown while scrolling, fades out once the page has been still for a moment, so it doesn't cover anything
      let idleT = 0;
      const wake = () => { sh.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => { if (document.activeElement !== sh) sh.classList.add('idle'); }, 2500); };
      addEventListener('scroll', wake, {passive: true});
      addEventListener('wheel', wake, {passive: true});
      addEventListener('touchmove', wake, {passive: true});
      sh.addEventListener('focus', wake); sh.addEventListener('blur', wake);
      wake();
      let ttT = 0;
      const toast = t => { tt.textContent = t; tt.hidden = false; clearTimeout(ttT); ttT = setTimeout(() => tt.hidden = true, 2200); };
      const link = () => {
        const q = new URLSearchParams();
        for (const el of fieldsToShare()) { const v = el.type === 'checkbox' || el.type === 'radio' ? (el.checked ? '1' : '0') : el.value; if (v !== '') q.set(el.id, v); }
        if (window.shareState) try { q.set('s', b64e(window.shareState.get())); } catch (_) {}
        return location.origin + location.pathname + '?' + q;
      };
      sh.onclick = async () => {
        const url = link();
        if (matchMedia('(pointer:coarse)').matches && navigator.share) {
          try { await navigator.share({title: document.title, url}); return; } catch (e) { if (e && e.name === 'AbortError') return; }
        }
        try { await navigator.clipboard.writeText(url); toast('链接已复制，打开就是现在这些数字'); }
        catch (_) { prompt('复制这个链接：', url); }
      };
    }

    // hides while scrolling down, comes back (pinned to the top) when scrolling up, back in place at the very top.
    // Pages with their own pinned bar read --msnav-top to sit under it.
    {
      let lastY = scrollY, up = false;
      const setTop = () => document.documentElement.style.setProperty('--msnav-top', (!up && scrollY > 0 ? nav.offsetHeight : 0) + 'px');
      const onScroll = () => {
        const y = scrollY;
        if (y <= nav.offsetHeight) up = false;
        else if (y > lastY + 6 && menu.hidden) up = true;
        else if (y < lastY - 6) up = false;
        nav.classList.toggle('msnav-up', up);
        nav.classList.toggle('msnav-stuck', !up && y > nav.offsetHeight);
        if (Math.abs(y - lastY) > 6 || y <= nav.offsetHeight) lastY = y;
        setTop();
      };
      addEventListener('scroll', onScroll, {passive: true});
      setTop();
    }

    const cur = nav.querySelector('.msnav-s [aria-current]');
    if (cur) {
      const s = nav.querySelector('.msnav-s');
      s.scrollLeft = cur.offsetLeft - (s.clientWidth - cur.offsetWidth) / 2;
    }

    const hub = document.getElementById('msnav-list');
    if (hub) hub.innerHTML = list.length
      ? list.map(p => `<a class="tool" href="${esc(p.url)}"><b>${esc(p.title)}</b><span>${esc(p.url.replace('/other/', ''))}</span></a>`).join('')
      : '<p>还没有工具。</p>';
  }).catch(() => {});
})();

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
  const off = document.querySelector('meta[name=remember][content=off]');
  const fieldsToKeep = () => [...document.querySelectorAll('input[id],select[id],textarea[id]')].filter(el =>
    !el.readOnly && !el.disabled && !el.closest('[data-noremember]') && !el.hasAttribute('data-noremember') &&
    !/^(file|password|hidden|button|submit|reset)$/i.test(el.type || ''));
  let saved = null, cleared = false;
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
.msnav{position:relative;z-index:30;flex:none;display:flex;align-items:center;gap:4px;box-sizing:border-box;width:auto;height:44px;padding:0 6px 0 4px;
  padding-left:max(4px,env(safe-area-inset-left));padding-right:max(6px,env(safe-area-inset-right));
  background:#1c1a18;color:#ece8e2;font:14px/1.2 -apple-system,BlinkMacSystemFont,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif;
  -webkit-text-size-adjust:100%;text-align:left;letter-spacing:normal}
.msnav *{box-sizing:border-box}
.msnav a{flex:none;min-width:auto;color:inherit;text-decoration:none;display:inline-flex;align-items:center;white-space:nowrap;min-height:34px;padding:0 12px;border-radius:999px;touch-action:manipulation}
.msnav a:hover{background:rgba(255,255,255,.1)}
.msnav a:focus-visible{outline:2px solid #e8674f;outline-offset:1px}
.msnav a[aria-current=page]{background:#c8371e;color:#fff;font-weight:600}
.msnav-home{flex:none;width:38px;justify-content:center;padding:0!important;font-size:18px}
.msnav-s{flex:1;min-width:0;display:flex;gap:2px;overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:none;-webkit-overflow-scrolling:touch;
  -webkit-mask-image:linear-gradient(90deg,#000 calc(100% - 24px),transparent);mask-image:linear-gradient(90deg,#000 calc(100% - 24px),transparent);padding-right:20px}
.msnav-s::-webkit-scrollbar{display:none}
.msnav-rs{flex:none;border:0;background:none;color:inherit;opacity:.7;font:inherit;font-size:13px;min-height:34px;padding:0 8px;border-radius:999px;cursor:pointer;white-space:nowrap}
.msnav-rs:hover{opacity:1;background:rgba(255,255,255,.1)}
@media print{.msnav{display:none}}`;

  fetch('/other/nav.json', {cache: 'no-cache'}).then(r => r.ok ? r.json() : []).then(list => {
    if (!Array.isArray(list)) return;
    const st = document.createElement('style');
    st.textContent = css;
    document.head.append(st);

    const nav = document.createElement('nav');
    nav.className = 'msnav';
    nav.setAttribute('aria-label', '工具');
    const isHub = here === '/other/';
    nav.innerHTML = `<a class="msnav-home" href="/other/" title="全部工具" aria-label="全部工具"${isHub ? ' aria-current="page"' : ''}>☰</a>`
      + `<div class="msnav-s">${list.map(p => `<a href="${esc(p.url)}"${norm(p.url) === here ? ' aria-current="page"' : ''}>${esc(p.title)}</a>`).join('')}</div>`
      + (!off && fieldsToKeep().length ? '<button class="msnav-rs" type="button" title="清除这页记住的输入，回到预设值">↺ 重填</button>' : '');

    // full-bleed: cancel the page's own body margin
    const bs = getComputedStyle(document.body);
    const [mt, mr, ml] = [bs.marginTop, bs.marginRight, bs.marginLeft].map(parseFloat);
    if (mt || mr || ml) nav.style.margin = `${-mt}px ${-mr}px ${mt}px ${-ml}px`;
    document.body.prepend(nav);

    const rs = nav.querySelector('.msnav-rs');
    if (rs) rs.onclick = () => {
      if (!confirm('清除这页记住的输入，回到预设值？')) return;
      try { localStorage.removeItem(RK); } catch (_) {}
      dispatchEvent(new Event('remember-reset')); // pages that keep more than plain fields clear theirs too
      cleared = true; location.reload();
    };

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

/* Anonymous usage counts for every page (PostHog, US), added at deploy time by build_nav.py. Deliberately not PostHog's own script: that one sends
   button texts and whole addresses, and here those can hold somebody's salary, file name or drawing.
   Sent: which page, where from (site only), device, browser, screen, language, which button (its id in the code, never its text), time spent.
   Never sent: anything typed, file names or contents, the part of the address after ? or #. The IP is used by PostHog for the country / city, then dropped.
   Pages add their own with window.stat?.('name', {…}): fixed words and numbers only, nothing a person wrote.
   Off for a device: the link at the foot of the page, or ?stats=off (?stats=on undoes it); also when the browser asks not to be tracked. */
(() => {
  if (window.stat) return;
  const KEY = 'phc_uBFVbmN6XJinxAQhTapSsEpWmdkszr8SHFhcXi6VXBoX', URL_ = 'https://us.i.posthog.com/batch/', OFF = 'stats-off';
  const L = k => { try { return localStorage.getItem(k) } catch (_) { return null } }, S = (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v) } catch (_) {} };
  const q = new URLSearchParams(location.search), want = q.get('stats');
  if (want === 'off' || want === 'on') { S(OFF, want === 'off' ? '1' : null); q.delete('stats'); history.replaceState(history.state, '', location.pathname + (q + '' ? '?' + q : '') + location.hash) }
  const asked = navigator.globalPrivacyControl === true || navigator.doNotTrack === '1';
  let on = location.hostname === 'mike-sam.github.io' && L(OFF) !== '1' && !asked && !navigator.webdriver;

  // ids that order by time, as PostHog wants for a visit
  const hex = (n, l) => n.toString(16).padStart(l, '0'), v7 = () => { const r = crypto.getRandomValues(new Uint8Array(10)), t = hex(Date.now(), 12), h = [...r].map(b => hex(b, 2)).join(''); return `${t.slice(0, 8)}-${t.slice(8)}-7${h.slice(1, 4)}-${'89ab'[r[2] & 3]}${h.slice(5, 8)}-${h.slice(8, 20)}` };
  const visit = () => { let s = null; try { s = JSON.parse(sessionStorage.getItem('stats-visit')) } catch (_) {} const n = Date.now(); if (!s || n - s.t > 18e5) s = { id: v7(), from: n }; s.t = n; try { sessionStorage.setItem('stats-visit', JSON.stringify(s)) } catch (_) {} return s.id };
  const u = navigator.userAgent, has = r => r.test(u), touchMac = has(/Macintosh/) && navigator.maxTouchPoints > 1;
  const os = has(/iPhone|iPad|iPod/) || touchMac ? 'iOS' : has(/Android/) ? 'Android' : has(/Windows/) ? 'Windows' : has(/Mac OS X/) ? 'Mac OS X' : has(/CrOS/) ? 'Chrome OS' : has(/Linux/) ? 'Linux' : 'Other';
  const kind = has(/iPad/) || touchMac || (os === 'Android' && !has(/Mobile/)) ? 'Tablet' : has(/Mobi|iPhone|Android/) ? 'Mobile' : 'Desktop';
  const [br, ver] = (() => { for (const [n, r] of [['Microsoft Edge', /Edg(?:A|iOS)?\/([\d.]+)/], ['Opera', /OPR\/([\d.]+)/], ['Samsung Internet', /SamsungBrowser\/([\d.]+)/], ['Firefox', /(?:Firefox|FxiOS)\/([\d.]+)/], ['Chrome', /(?:Chrome|CriOS)\/([\d.]+)/], ['Safari', /Version\/([\d.]+).*Safari/]]) { const m = u.match(r); if (m) return [n, parseFloat(m[1])] } return ['Other', 0] })();
  const ref = (() => { try { const r = new URL(document.referrer); return r.hostname === location.hostname ? [r.origin + r.pathname, r.hostname] : [r.origin + '/', r.hostname] } catch (_) { return ['$direct', '$direct'] } })();
  const base = { $process_person_profile: false, $lib: 'small-stats', $host: location.hostname, $pathname: location.pathname, $current_url: location.origin + location.pathname, title: document.title.slice(0, 60),
    $referrer: ref[0], $referring_domain: ref[1], $os: os, $browser: br, $browser_version: ver, $device_type: kind, $device: has(/iPhone/) ? 'iPhone' : kind === 'Tablet' && os === 'iOS' ? 'iPad' : (u.match(/Android [\d.]+; ([^;)]+)/) || [])[1] || '',
    $screen_width: screen.width, $screen_height: screen.height, $viewport_width: innerWidth, $viewport_height: innerHeight, $browser_language: navigator.language, $timezone: (Intl.DateTimeFormat().resolvedOptions() || {}).timeZone, dark: matchMedia('(prefers-color-scheme:dark)').matches };
  for (const k of ['utm_source', 'utm_medium', 'utm_campaign']) if (q.get(k)) base[k] = q.get(k).slice(0, 40);

  let me = null, Q = [], timer = 0, n = 0;
  const flush = () => { clearTimeout(timer); timer = 0; if (!Q.length) return; const batch = Q; Q = []; try { fetch(URL_, { method: 'POST', keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ api_key: KEY, batch }) }).catch(() => {}) } catch (_) {} };
  const stat = window.stat = (event, props) => {
    if (!on || n++ > 500) return; if (!me) { me = L('stats-id'); base.new_visitor = !me; if (!me) { me = v7(); S('stats-id', me) } }
    Q.push({ event, distinct_id: me, uuid: v7(), timestamp: new Date().toISOString(), properties: { ...base, $session_id: visit(), ...props } }); if (Q.length > 30) flush(); else if (!timer) timer = setTimeout(flush, 4000) };

  // which button: what the code calls it. Its text and its value are left out, they may be somebody's own words
  const ok = v => v && /^[a-z][\w+-]{0,23}$/i.test(v), names = ['a', 't', 'm', 'k', 'x', 'h', 'l', 'for', 'info', 'as', 'clr', 'mv', 'theme'];
  const nameOf = e => { if (e.id && ok(e.id)) return e.id; for (const k of names) { const v = e.dataset && e.dataset[k]; if (v !== undefined && ok(v) && v.length < 14 && !/^(?=.*\d)[a-z0-9]{7}$/.test(v)) return k + ':' + v }
    if (e.tagName === 'A') { try { const l = new URL(e.href); return 'link:' + (l.hostname === location.hostname ? l.pathname : l.hostname) } catch (_) { return 'link' } } const c = [...(e.classList || [])].find(ok), p = e.closest('[id]'); return (p && ok(p.id) ? '#' + p.id + ' ' : '') + (c ? '.' + c : e.tagName.toLowerCase()) };
  addEventListener('click', e => { const t = e.target.closest && e.target.closest('button,a[href],summary,input[type=checkbox],input[type=radio],[role=button],[role=switch]'); if (t && !t.closest('.stats-note')) stat('click', { button: nameOf(t) }) }, true);
  addEventListener('change', e => { const t = e.target; if (t.tagName === 'SELECT') stat('click', { button: nameOf(t) }) }, true);
  addEventListener('error', e => { if (e.filename && e.error) stat('page error', { where: e.filename.split('?')[0].replace(location.origin, '') + ':' + e.lineno + ':' + e.colno, what: String(e.error.name) }) });

  // time really looked at
  let seen = 0, since = document.hidden ? 0 : Date.now();
  const leave = () => { if (since) { seen += Date.now() - since; since = 0; stat('$pageleave', { seconds: Math.round(seen / 1000) }) } flush() };
  document.addEventListener('visibilitychange', () => { if (document.hidden) leave(); else since = Date.now() }); addEventListener('pagehide', leave);
  stat('$pageview');

  // said openly at the foot of the page, with the way out
  const note = () => { const home = document.querySelector('[data-stats-note]') || document.querySelector('main#view #empty') || [...document.querySelectorAll('main')].find(m => m.id !== 'view'); if (!home || asked) return;
    const p = document.createElement('p'), b = document.createElement('button'); p.className = 'stats-note'; p.style.cssText = 'margin:28px 0 8px;font-size:12px;line-height:1.6;text-align:center;opacity:.65'; b.type = 'button'; b.style.cssText = 'border:0;background:none;color:inherit;font:inherit;text-decoration:underline;cursor:pointer;padding:6px';
    const show = () => { const off = L(OFF) === '1'; p.replaceChildren(off ? '这台设备没有统计。' : '有匿名统计：看了哪页、用了哪些按钮、设备和大概城市。不含你的文件和输入的内容。', b); b.textContent = off ? '重新开启' : '不要统计我' };
    b.onclick = () => { const off = L(OFF) === '1'; S(OFF, off ? null : '1'); on = off && location.hostname === 'mike-sam.github.io' && !navigator.webdriver; if (!on) Q = []; show() }; show(); home.append(p) };
  note();
})();

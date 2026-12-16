/* Stacked bar chart (本金 + 利息 per year) shared by the calculators under /other/.
   StackChart.draw(box, rows, opt)
     rows: [{x: label, p: principal, i: interest, ...extra}]
     opt:  {target, targetLabel, marker: index where contributions stop, markerLabel, tip(row) -> html}
   Colours are CSS variables --c-p / --c-i (set by the page, light/dark). */
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const cf = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });
  const el = (t, a, p) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); if (p) p.append(e); return e };
  function nice(max) {
    if (!(max > 0)) return { step: 1, top: 1 };
    const raw = max / 4, m = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / m;
    const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * m;
    return { step, top: Math.ceil(max / step) * step };
  }
  const topRound = (x, y, w, h, r) => {
    r = Math.min(r, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
  };
  function draw(box, rows, opt = {}) {
    box.textContent = ''; box.style.position = 'relative';
    if (!rows.length) return;
    // opt.pct: every bar is 100%, showing the share of each part (principal stays visible when interest dwarfs it)
    const pct = !!opt.pct;
    if (pct) rows = rows.map(r => { const t = (r.p + r.i) || 1; return { ...r, p: r.p / t, n: (r.n || 0) / t, i: r.i / t, _o: r } });
    const W = Math.max(280, box.clientWidth || 600), H = W < 520 ? 230 : 280;
    const pl = 46, pr = 10, pt = 14, pb = 26, pw = W - pl - pr, ph = H - pt - pb;
    const max = pct ? 1 : Math.max(opt.target || 0, ...rows.map(r => r.p + r.i)) * 1.04;
    const { step, top } = pct ? { step: .25, top: 1 } : nice(max);
    const y = v => pt + ph - v / top * ph;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': opt.label || '每年本金和利息' }, box);
    svg.style.display = 'block'; svg.style.maxWidth = '100%'; svg.style.height = 'auto'; svg.style.overflow = 'visible';
    for (let v = 0; v <= top + 1e-9; v += step) {
      el('line', { x1: pl, x2: W - pr, y1: y(v), y2: y(v), stroke: 'var(--line)', 'stroke-width': 1 }, svg);
      const t = el('text', { x: pl - 6, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 11, fill: 'var(--mut)' }, svg); t.textContent = pct ? Math.round(v * 100) + '%' : v ? cf.format(v) : '0';
    }
    const n = rows.length, slot = pw / n, bw = Math.max(2, Math.min(28, slot - Math.max(2, slot * .25)));
    const every = Math.max(1, Math.ceil(n / Math.max(4, Math.floor(pw / 46))));
    const bars = [];
    rows.forEach((r, k) => {
      const cx = pl + slot * k + slot / 2, x = cx - bw / 2;
      const g = el('g', {}, svg);
      // segments bottom-up: this year's deposit (r.n, optional; it's the same every year, so a steady band at the base),
      // principal saved before this year, interest
      const segs = [[r.n || 0, 'var(--c-n)'], [r.p - (r.n || 0), 'var(--c-p)'], [r.i, 'var(--c-i)']].filter(q => q[0] > 0);
      let acc = 0, below = y(0);
      const vis = segs.map(([v, c]) => { const y0 = y(acc), y1 = y(acc + v); acc += v; return { y0, y1, c } }).filter(q => q.y0 - q.y1 > .5);
      vis.forEach((q, j) => {
        const gap = j ? 2 : 0, top = q.y1, h = Math.min(below, q.y0) - gap - top;
        if (h <= 0) return;
        if (j === vis.length - 1) el('path', { d: topRound(x, top, bw, h, 4), fill: q.c }, g);
        else el('rect', { x, y: top, width: bw, height: h, fill: q.c }, g);
        below = top;
      });
      bars.push(g);
      if (k % every === 0 || k === n - 1) {
        if (k === n - 1 && k % every && (k % every) < every * .6) {} else {
          const t = el('text', { x: cx, y: H - 8, 'text-anchor': 'middle', 'font-size': 11, fill: 'var(--mut)' }, svg); t.textContent = r.x;
        }
      }
    });
    if (opt.marker != null && opt.marker > 0 && opt.marker < n) {
      const mx = pl + slot * opt.marker;
      el('line', { x1: mx, x2: mx, y1: pt, y2: pt + ph, stroke: 'var(--mut)', 'stroke-width': 1, 'stroke-dasharray': '3 3' }, svg);
      const t = el('text', { x: mx + 4, y: pt + 10, 'font-size': 11, fill: 'var(--mut)' }, svg); t.textContent = opt.markerLabel || '';
    }
    if (opt.target && !pct) {
      const ty = y(opt.target);
      el('line', { x1: pl, x2: W - pr, y1: ty, y2: ty, stroke: 'var(--ink)', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' }, svg);
      const t = el('text', { x: pl + 4, y: ty - 5, 'font-size': 11, 'font-weight': 600, fill: 'var(--ink)' }, svg); t.textContent = opt.targetLabel || '目标';
    }
    // hover / tap layer: one full-height target per year
    const tip = document.createElement('div');
    tip.style.cssText = 'position:absolute;pointer-events:none;background:var(--pan);color:var(--ink);border:1px solid var(--line);border-radius:10px;padding:7px 10px;font-size:13px;line-height:1.5;box-shadow:0 4px 16px rgba(0,0,0,.18);white-space:nowrap;display:none;z-index:2';
    box.append(tip);
    const hit = el('rect', { x: pl, y: pt, width: pw, height: ph, fill: 'transparent' }, svg);
    hit.style.cursor = 'crosshair';
    let cur = -1;
    const show = ev => {
      const r = svg.getBoundingClientRect(), sx = (ev.clientX - r.left) * W / r.width;
      const k = Math.max(0, Math.min(n - 1, Math.floor((sx - pl) / slot)));
      if (k !== cur) { if (cur >= 0) bars[cur].style.opacity = ''; bars.forEach((b, j) => b.style.opacity = j === k ? '1' : '.55'); cur = k }
      tip.innerHTML = opt.tip ? opt.tip(rows[k]._o || rows[k]) : rows[k].x;
      tip.style.display = 'block';
      const bx = (pl + slot * k + slot / 2) * r.width / W, tw = tip.offsetWidth;
      tip.style.left = Math.max(0, Math.min(box.clientWidth - tw, bx - tw / 2)) + 'px';
      tip.style.top = Math.max(0, (y(rows[k].p + rows[k].i)) * r.height / H - tip.offsetHeight - 10) + 'px';
    };
    const hide = () => { tip.style.display = 'none'; bars.forEach(b => b.style.opacity = ''); cur = -1 };
    hit.addEventListener('pointermove', show); hit.addEventListener('pointerdown', show);
    hit.addEventListener('pointerleave', ev => { if (ev.pointerType === 'mouse') hide() });
    document.addEventListener('pointerdown', ev => { if (!box.contains(ev.target)) hide() });
  }
  window.StackChart = { draw };
})();

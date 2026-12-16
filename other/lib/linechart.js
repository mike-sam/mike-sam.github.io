/* Line chart for the calculators under /other/.
   LineChart.draw(box, {xs:[labels], series:[{name, color, values:[...], dash}], fmtX, tip(i) -> html, yLabel})
   Lines are 2px, named at their right ends (no legend needed), one crosshair + tooltip on hover/tap. */
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const cf = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 });
  const el = (t, a, p) => { const e = document.createElementNS(NS, t); for (const k in a) e.setAttribute(k, a[k]); if (p) p.append(e); return e };
  function nice(min, max) {
    const raw = (max - min) / 4 || 1, m = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / m;
    const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * m;
    return { step, lo: Math.floor(min / step) * step, hi: Math.ceil(max / step) * step };
  }
  function draw(box, o) {
    box.textContent = ''; box.style.position = 'relative';
    const xs = o.xs, S = o.series.filter(s => s.values && s.values.length);
    if (!xs.length || !S.length) return;
    const W = Math.max(280, box.clientWidth || 600), H = W < 520 ? 230 : 280;
    const names = S.map(s => s.name), lw = Math.min(110, Math.max(...names.map(n => n.length)) * 12 + 8);
    const pl = 46, pr = lw, pt = 12, pb = 26, pw = W - pl - pr, ph = H - pt - pb;
    let vmin = Infinity, vmax = -Infinity;
    for (const s of S) for (const v of s.values) if (isFinite(v)) { vmin = Math.min(vmin, v); vmax = Math.max(vmax, v) }
    vmin = Math.min(0, vmin);
    const { step, lo, hi } = nice(vmin, vmax * 1.03);
    const n = xs.length, x = i => pl + (n === 1 ? pw / 2 : i / (n - 1) * pw), y = v => pt + ph - (v - lo) / (hi - lo) * ph;
    const svg = el('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', 'aria-label': o.label || '' }, box);
    svg.style.cssText = 'display:block;max-width:100%;height:auto;overflow:visible';
    for (let v = lo; v <= hi + 1e-9; v += step) {
      el('line', { x1: pl, x2: pl + pw, y1: y(v), y2: y(v), stroke: 'var(--line)', 'stroke-width': 1 }, svg);
      const t = el('text', { x: pl - 6, y: y(v) + 4, 'text-anchor': 'end', 'font-size': 11, fill: 'var(--mut)' }, svg);
      t.textContent = Math.abs(v) < 1e-9 ? '0' : cf.format(v);
    }
    const every = Math.max(1, Math.ceil(n / Math.max(4, Math.floor(pw / 48))));
    xs.forEach((lab, i) => {
      if (i % every && i !== n - 1) return;
      if (i === n - 1 && i % every && i % every < every * .6) return;
      const t = el('text', { x: x(i), y: H - 8, 'text-anchor': 'middle', 'font-size': 11, fill: 'var(--mut)' }, svg);
      t.textContent = o.fmtX ? o.fmtX(lab, i) : lab;
    });
    // end labels, nudged apart so they don't overlap
    const ends = S.map(s => { let i = s.values.length - 1; while (i > 0 && !isFinite(s.values[i])) i--; return { s, i, y: y(s.values[i]) } }).sort((a, b) => a.y - b.y);
    for (let k = 1; k < ends.length; k++) if (ends[k].y - ends[k - 1].y < 14) ends[k].y = ends[k - 1].y + 14;
    for (const s of S) {
      let d = '';
      s.values.forEach((v, i) => { if (isFinite(v)) d += (d ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(v).toFixed(1) });
      el('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round', ...(s.dash ? { 'stroke-dasharray': '5 4' } : {}) }, svg);
    }
    for (const e of ends) {
      el('circle', { cx: x(e.i), cy: y(e.s.values[e.i]), r: 3.5, fill: e.s.color, stroke: 'var(--pan)', 'stroke-width': 2 }, svg);
      const t = el('text', { x: x(e.i) + 7, y: e.y + 4, 'font-size': 12, fill: 'var(--ink)' }, svg); t.textContent = e.s.name;
    }
    // crosshair + tooltip
    const cross = el('line', { y1: pt, y2: pt + ph, stroke: 'var(--mut)', 'stroke-width': 1, 'stroke-dasharray': '3 3', visibility: 'hidden' }, svg);
    const dots = S.map(s => el('circle', { r: 4, fill: s.color, stroke: 'var(--pan)', 'stroke-width': 2, visibility: 'hidden' }, svg));
    const tip = document.createElement('div');
    tip.style.cssText = 'position:absolute;pointer-events:none;background:var(--pan);color:var(--ink);border:1px solid var(--line);border-radius:10px;padding:7px 10px;font-size:13px;line-height:1.5;box-shadow:0 4px 16px rgba(0,0,0,.18);white-space:nowrap;display:none;z-index:2';
    box.append(tip);
    const hit = el('rect', { x: pl, y: pt, width: pw, height: ph, fill: 'transparent' }, svg); hit.style.cursor = 'crosshair';
    const show = ev => {
      const r = svg.getBoundingClientRect(), sx = (ev.clientX - r.left) * W / r.width;
      const i = Math.max(0, Math.min(n - 1, Math.round((sx - pl) / pw * (n - 1))));
      cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
      S.forEach((s, k) => { const v = s.values[i]; if (isFinite(v)) { dots[k].setAttribute('cx', x(i)); dots[k].setAttribute('cy', y(v)); dots[k].setAttribute('visibility', 'visible') } else dots[k].setAttribute('visibility', 'hidden') });
      tip.innerHTML = o.tip ? o.tip(i) : xs[i]; tip.style.display = 'block';
      const bx = x(i) * r.width / W, tw = tip.offsetWidth;
      tip.style.left = Math.max(0, Math.min(box.clientWidth - tw, bx + 12 > box.clientWidth - tw ? bx - tw - 12 : bx + 12)) + 'px';
      tip.style.top = '4px';
    };
    const hide = () => { tip.style.display = 'none'; cross.setAttribute('visibility', 'hidden'); dots.forEach(d => d.setAttribute('visibility', 'hidden')) };
    hit.addEventListener('pointermove', show); hit.addEventListener('pointerdown', show);
    hit.addEventListener('pointerleave', ev => { if (ev.pointerType === 'mouse') hide() });
    document.addEventListener('pointerdown', ev => { if (!box.contains(ev.target)) hide() });
  }
  window.LineChart = { draw };
})();

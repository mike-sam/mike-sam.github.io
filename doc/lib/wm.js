/* Watermarks for the /doc tools, drawn onto a canvas so any language works.
   WM.draw(ctx, box {x,y,w,h} in canvas px, opts {text, style, alpha, color:'r,g,b', size, angle (deg, diag / tile), corners})
   styles: diag (one line across the middle), tile (repeated over the whole box),
           corner (a band with two lines across the top-left corner), horiz (one line, straight). */
(function () {
  const FONT = '-apple-system,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif';
  const fit = (ctx, t, weight, maxW, maxFs) => { ctx.font = `${weight} 100px ${FONT}`; return Math.min(maxFs, maxW / Math.max(1, ctx.measureText(t).width) * 100) };
  function draw(ctx, b, o) {
    const t = (o.text || '').trim(); if (!t || b.w <= 0 || b.h <= 0) return;
    const S = o.size || 1, m = Math.min(b.w, b.h), col = `rgba(${o.color || '60,60,60'},${o.alpha == null ? .35 : o.alpha})`;
    ctx.save(); ctx.fillStyle = ctx.strokeStyle = col; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const style = o.style || 'diag';
    if (style === 'tile') {
      ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip();
      const fs = Math.max(6, m * .045 * S); ctx.font = `600 ${fs}px ${FONT}`;
      const tw = ctx.measureText(t).width + fs * 2.2, lh = fs * 3.4, R = Math.hypot(b.w, b.h) / 2;
      ctx.translate(b.x + b.w / 2, b.y + b.h / 2); ctx.rotate(-(o.angle == null ? 30 : o.angle) * Math.PI / 180);
      let row = 0;
      for (let y = -R - lh; y <= R + lh; y += lh, row++) { const off = (row % 2) * tw / 2; for (let x = -R - tw + off; x <= R + tw; x += tw) ctx.fillText(t, x, y) }
    } else if (style === 'corner') {
      // a band across a corner, lines above and below the text; o.corners: any of tl, tr, bl, br (default tl)
      const d = m * .34 * S, band = m * .085 * S, L = d * Math.SQRT2 * 1.25;
      // the band stays on the card: drawn only inside the box, its centre kept within it however far it was dragged
      ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip();
      for (const k of (o.corners && o.corners.length ? o.corners : ['tl'])) {
        const { x: cx, y: cy } = cornerCentre(b, o, k);
        ctx.save(); ctx.translate(cx, cy); const a = (o.angle == null ? 45 : o.angle) * Math.PI / 180; ctx.rotate(k === 'tl' || k === 'br' ? -a : a);   // always reads left to right
        ctx.lineWidth = Math.max(1, band * .07);
        for (const y of [-band / 2, band / 2]) { ctx.beginPath(); ctx.moveTo(-L / 2, y); ctx.lineTo(L / 2, y); ctx.stroke() }
        const fs = fit(ctx, t, 700, L * .82, band * .62); ctx.font = `700 ${fs}px ${FONT}`; ctx.fillText(t, 0, 0);
        ctx.restore();
      }
    } else {
      const ang = style === 'horiz' ? 0 : o.angle == null ? Math.atan2(b.h, b.w) : o.angle * Math.PI / 180;
      // the longest straight line that fits the box at this angle
      const c = Math.abs(Math.cos(ang)), sn = Math.abs(Math.sin(ang)), len = style === 'horiz' ? b.w * .85 : Math.min(c > 1e-3 ? b.w / c : 1e9, sn > 1e-3 ? b.h / sn : 1e9) * .82;
      const fs = fit(ctx, t, 600, len, m * .22) * S; ctx.font = `600 ${fs}px ${FONT}`;
      ctx.translate(b.x + b.w / 2, b.y + b.h / 2); ctx.rotate(-ang); ctx.fillText(t, 0, 0);
    }
    ctx.restore();
  }
  // "自动" colour, pixel by pixel: `layer` holds the watermark (any colour, its alpha is used); where the paper or
  // card underneath is dark the text becomes white, where it is light the text becomes `light`.
  function colorize(layer, bg, light = '40,40,40') {   // recolours `layer` in place from the canvas `bg` (same size)
    const W = layer.width, H = layer.height, lx = layer.getContext('2d'), L = lx.getImageData(0, 0, W, H), d = L.data;
    // judge brightness on a softened copy so fine print or noise doesn't make the text speckled
    const t = document.createElement('canvas'); t.width = W; t.height = H; const x = t.getContext('2d');
    try { x.filter = `blur(${Math.max(2, Math.round(W / 300))}px)` } catch (_) {}
    x.drawImage(bg, 0, 0, W, H); const g = x.getImageData(0, 0, W, H).data;
    const [lr, lg, lb] = light.split(',').map(Number);
    for (let i = 0; i < d.length; i += 4) {
      if (!d[i + 3]) continue;
      const dark = (.2126 * g[i] + .7152 * g[i + 1] + .0722 * g[i + 2]) < 128;
      d[i] = dark ? 255 : lr; d[i + 1] = dark ? 255 : lg; d[i + 2] = dark ? 255 : lb;
    }
    lx.putImageData(L, 0, 0); return layer;
  }
  function adapt(ctx, layer, light) { colorize(layer, ctx.canvas, light); ctx.drawImage(layer, 0, 0) }
  // a small ↺ beside each setting puts it back to its default; defs: {id: () => value} for defaults that depend on something
  let styled = false;
  function resets(ids, defs = {}) {
    if (!styled) { styled = true; const st = document.createElement('style'); st.textContent = '.wm-lh{display:flex;align-items:center;gap:6px;min-height:24px}.wm-lh .wm-lt{flex:1}.wm-rs{border:0;background:none;color:var(--mut);font-size:15px;line-height:1;padding:3px 6px;cursor:pointer;border-radius:6px}.wm-rs:hover{color:var(--acc)}.wm-rs[hidden]{display:none}'; document.head.append(st) }
    for (const id of ids) {
      const el = document.getElementById(id); if (!el) continue; const lab = el.closest('label'); if (!lab || lab.querySelector('.wm-rs')) continue;
      const def = defs[id] || (() => el.tagName === 'SELECT' ? ([...el.options].find(o => o.defaultSelected) || el.options[0]).value : el.defaultValue);
      // name, current value and ↺ on one line above the control
      const head = document.createElement('div'); head.className = 'wm-lh'; const lt = document.createElement('span'); lt.className = 'wm-lt';
      while (lab.firstChild && lab.firstChild !== el) lt.append(lab.firstChild);
      const b = document.createElement('button'); b.type = 'button'; b.className = 'wm-rs'; b.textContent = '↺'; b.title = '恢复默认'; b.setAttribute('aria-label', '恢复默认');
      b.onclick = e => { e.preventDefault(); el.value = def(); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })) };
      head.append(lt, b); lab.insertBefore(head, el);
      const sync = () => { b.hidden = String(el.value) === String(def()) };   // only shown once the setting differs from its default
      el.addEventListener('input', sync); el.addEventListener('change', sync); setTimeout(sync, 0);
      (window.__wmSync = window.__wmSync || []).push(sync);
    }
  }
  const resync = () => (window.__wmSync || []).forEach(f => f());
  // where a corner band sits (canvas px), for hit-testing a drag
  function cornerCentre(b, o, k) {
    const S = o.size || 1, m = Math.min(b.w, b.h), d = m * .34 * S, off = o.offset || { x: 0, y: 0 }, sx = k[1] === 'l' ? 1 : -1, sy = k[0] === 't' ? 1 : -1;
    const cl = (v, a, z) => Math.max(a, Math.min(z, v)), e = Math.min(d * .3, Math.min(b.w, b.h) / 2);
    return { x: cl((k[1] === 'l' ? b.x + d / 2 : b.x + b.w - d / 2) + sx * off.x * m, b.x + e, b.x + b.w - e), y: cl((k[0] === 't' ? b.y + d / 2 : b.y + b.h - d / 2) + sy * off.y * m, b.y + e, b.y + b.h - e), r: d * .75, sx, sy, m };
  }
  window.WM = { cornerCentre, resync, draw, adapt, colorize, resets, styles: [['diag', '中间斜字'], ['tile', '重复铺满'], ['corner', '角落斜条'], ['horiz', '中间横字']] };
})();

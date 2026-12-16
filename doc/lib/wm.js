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
      for (const k of (o.corners && o.corners.length ? o.corners : ['tl'])) {
        const cx = k[1] === 'l' ? b.x + d / 2 : b.x + b.w - d / 2, cy = k[0] === 't' ? b.y + d / 2 : b.y + b.h - d / 2;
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
  function adapt(ctx, layer, light = '40,40,40') {
    const W = ctx.canvas.width, H = ctx.canvas.height, base = ctx.getImageData(0, 0, W, H), b = base.data;
    const Ld = layer.getContext('2d').getImageData(0, 0, W, H).data;
    // judge brightness on a softened copy so fine print or noise on a card doesn't make the text speckled
    let g = b;
    try { const t = document.createElement('canvas'); t.width = W; t.height = H; const x = t.getContext('2d'); x.filter = `blur(${Math.max(2, Math.round(W / 300))}px)`; x.drawImage(ctx.canvas, 0, 0); g = x.getImageData(0, 0, W, H).data } catch (_) {}
    const [lr, lg, lb] = light.split(',').map(Number);
    for (let i = 0; i < b.length; i += 4) {
      const a = Ld[i + 3] / 255; if (!a) continue;
      const dark = (.2126 * g[i] + .7152 * g[i + 1] + .0722 * g[i + 2]) < 128;
      const r = dark ? 255 : lr, gg = dark ? 255 : lg, bb = dark ? 255 : lb;
      b[i] = b[i] * (1 - a) + r * a; b[i + 1] = b[i + 1] * (1 - a) + gg * a; b[i + 2] = b[i + 2] * (1 - a) + bb * a;
    }
    ctx.putImageData(base, 0, 0);
  }
  // a small ↺ beside each setting puts it back to its default; defs: {id: () => value} for defaults that depend on something
  let styled = false;
  function resets(ids, defs = {}) {
    if (!styled) { styled = true; const st = document.createElement('style'); st.textContent = '.wm-rs{border:0;background:none;color:var(--mut);font-size:14px;line-height:1;padding:2px 4px;margin-left:4px;cursor:pointer;border-radius:6px;vertical-align:1px}.wm-rs:hover{color:var(--acc)}'; document.head.append(st) }
    for (const id of ids) {
      const el = document.getElementById(id); if (!el) continue; const lab = el.closest('label'); if (!lab || lab.querySelector('.wm-rs')) continue;
      const def = defs[id] || (() => el.tagName === 'SELECT' ? ([...el.options].find(o => o.defaultSelected) || el.options[0]).value : el.defaultValue);
      const b = document.createElement('button'); b.type = 'button'; b.className = 'wm-rs'; b.textContent = '↺'; b.title = '恢复默认'; b.setAttribute('aria-label', '恢复默认');
      b.onclick = e => { e.preventDefault(); el.value = def(); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })) };
      lab.insertBefore(b, el);
    }
  }
  window.WM = { draw, adapt, resets, styles: [['diag', '中间斜字'], ['tile', '重复铺满'], ['corner', '角落斜条'], ['horiz', '中间横字']] };
})();

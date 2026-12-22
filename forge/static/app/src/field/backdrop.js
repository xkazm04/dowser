// @ts-check
// The still part of the field map, painted once per size: night, sky grid, the depth lines of the ground water under the
// files, faint constellations, and every file as an unlit star. paintNames writes the folder names, over whatever stage.js has drawn. The moving part is stage.js.

/** @typedef {{stage: string, stage2: string, line: string, ink: string, dim: string, agent: string, core: string, struck: string,
 *   built: string, contradicted: string, real: string, unclear: string, sans: string, mono: string}} Palette */

/** `#rrggbb` with an alpha. @param {string} hex @param {number} a */
export function alpha(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${a})`;
}

/** @param {number} w @param {number} h @param {number} dpr */
export function newCanvas(w, h, dpr) {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w * dpr)); c.height = Math.max(1, Math.round(h * dpr));
  const g = /** @type {CanvasRenderingContext2D} */ (c.getContext('2d'));
  g.scale(dpr, dpr);
  return { c, g };
}

/** How dense the stars are over the stage, on a coarse grid; `warm` is the share of the violet folders. @param {import('./layout.js').Layout} l @param {number} step @param {number} spread */
function densityOf(l, step, spread) {
  const cols = Math.ceil(l.w / step) + 1, rows = Math.ceil(l.h / step) + 1;
  const d = new Float32Array(cols * rows), warm = new Float32Array(cols * rows), k = 1 / (2 * spread * spread), far = spread * 2.8;
  for (const s of l.stars) {
    const v = 0.55 + s.r * 0.3, tint = (s.region * 0.37) % 1;
    const x0 = Math.max(0, Math.floor((s.x - far) / step)), x1 = Math.min(cols - 1, Math.ceil((s.x + far) / step));
    const y0 = Math.max(0, Math.floor((s.y - far) / step)), y1 = Math.min(rows - 1, Math.ceil((s.y + far) / step));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = x * step - s.x, dy = y * step - s.y, q = v * Math.exp(-(dx * dx + dy * dy) * k);
      d[y * cols + x] += q; warm[y * cols + x] += q * tint;
    }
  }
  const at = l.stars.map((s) => d[Math.round(s.y / step) * cols + Math.round(s.x / step)]).sort((a, b) => a - b);
  return { d, warm, cols, rows, mid: at[Math.floor(at.length / 2)] || 1 };
}

/** Lines of equal depth (marching squares). @param {CanvasRenderingContext2D} g @param {Float32Array} d @param {number} cols @param {number} rows @param {number} step @param {number} level */
function traceLevel(g, d, cols, rows, step, level) {
  g.beginPath();
  for (let y = 0; y < rows - 1; y++) for (let x = 0; x < cols - 1; x++) {
    const a = d[y * cols + x], b = d[y * cols + x + 1], c = d[(y + 1) * cols + x + 1], e = d[(y + 1) * cols + x];
    const code = (a > level ? 8 : 0) | (b > level ? 4 : 0) | (c > level ? 2 : 0) | (e > level ? 1 : 0);
    if (code === 0 || code === 15) continue;
    const top = [x + (level - a) / (b - a), y], right = [x + 1, y + (level - b) / (c - b)], low = [x + (level - e) / (c - e), y + 1], left = [x, y + (level - a) / (e - a)];
    /** @param {number[]} p @param {number[]} q */
    const seg = (p, q) => { g.moveTo(p[0] * step, p[1] * step); g.lineTo(q[0] * step, q[1] * step); };
    if (code === 1 || code === 14) seg(left, low); else if (code === 2 || code === 13) seg(low, right);
    else if (code === 3 || code === 12) seg(left, right); else if (code === 4 || code === 11) seg(top, right);
    else if (code === 6 || code === 9) seg(top, low); else if (code === 7 || code === 8) seg(left, top);
    else if (code === 5) { seg(left, top); seg(low, right); } else { seg(left, low); seg(top, right); }
  }
  g.stroke();
}

/** Star-atlas grid: circles around a pole above the stage and the lines that leave it, with ticks on the frame. @param {CanvasRenderingContext2D} g @param {number} w @param {number} h @param {Palette} c */
function skyGrid(g, w, h, c) {
  const px = w * 0.62, py = -h * 0.9, ring = Math.max(70, h * 0.24);
  g.lineWidth = 1; g.strokeStyle = alpha(c.dim, 0.07);
  for (let r = h * 0.9 + ring * 0.4; r < Math.hypot(w, h * 2); r += ring) { g.beginPath(); g.arc(px, py, r, 0, Math.PI); g.stroke(); }
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI;
    g.beginPath(); g.moveTo(px + Math.cos(a) * h * 0.8, py + Math.sin(a) * h * 0.8); g.lineTo(px + Math.cos(a) * w * 2, py + Math.sin(a) * w * 2); g.stroke();
  }
  if (w < 640) return;
  g.strokeStyle = alpha(c.dim, 0.22); g.beginPath();
  for (let x = 24, i = 0; x < w - 12; x += 12, i++) { const t = i % 5 ? 3 : 6; g.moveTo(x, 0); g.lineTo(x, t); g.moveTo(x, h); g.lineTo(x, h - t); }
  for (let y = 24, i = 0; y < h - 12; y += 12, i++) { const t = i % 5 ? 3 : 6; g.moveTo(0, y); g.lineTo(t, y); g.moveTo(w, y); g.lineTo(w - t, y); }
  g.stroke();
}

/** Text with a dark edge, readable over stars. @param {CanvasRenderingContext2D} g @param {string} text @param {number} x @param {number} y @param {string} color @param {string} edge */
export function inkText(g, text, x, y, color, edge) {
  g.lineJoin = 'round'; g.lineWidth = 4; g.strokeStyle = edge; g.strokeText(text, x, y); g.fillStyle = color; g.fillText(text, x, y);
}

/** The night without any file, also the empty state. @param {CanvasRenderingContext2D} g @param {number} w @param {number} h @param {Palette} c */
export function paintNight(g, w, h, c) {
  g.fillStyle = c.stage; g.fillRect(0, 0, w, h);
  const glow = g.createRadialGradient(w * 0.5, h * 0.42, 0, w * 0.5, h * 0.42, Math.max(w * 0.62, h));
  glow.addColorStop(0, alpha(c.stage2, 0.95)); glow.addColorStop(1, alpha(c.stage2, 0));
  g.fillStyle = glow; g.fillRect(0, 0, w, h);
  skyGrid(g, w, h, c);
}

/** @param {import('./layout.js').Layout} l @param {number} dpr @param {Palette} c */
export function paintBackdrop(l, dpr, c) {
  const { w, h } = l, { c: canvas, g } = newCanvas(w, h, dpr);
  paintNight(g, w, h, c);
  if (!l.stars.length) return canvas;
  const compact = w < 640, step = compact ? 4 : 5;
  const spread = Math.max(9, Math.min(compact ? 17 : 27, Math.sqrt((w * h) / l.stars.length) * 0.85));
  const { d, warm, cols, rows, mid } = densityOf(l, step, spread);
  // The water: a soft body of light, deeper where more code is.
  const { c: soft, g: sg } = newCanvas(cols, rows, 1), img = sg.createImageData(cols, rows);
  for (let i = 0; i < d.length; i++) {
    const v = Math.min(1, d[i] / (mid * 1.7)), t = d[i] ? warm[i] / d[i] : 0;
    img.data[i * 4] = 48 + 62 * t + 26 * v; img.data[i * 4 + 1] = 78 - 22 * t + 26 * v; img.data[i * 4 + 2] = 196 + 34 * v;
    img.data[i * 4 + 3] = 255 * 0.42 * v ** 0.8;
  }
  sg.putImageData(img, 0, 0);
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  g.drawImage(soft, -step / 2, -step / 2, cols * step, rows * step);
  [0.1, 0.28, 0.5, 0.78, 1.12, 1.5].forEach((lv, i) => {
    g.strokeStyle = alpha(i % 2 ? '#8e8bff' : '#6f86ff', [0.42, 0.26, 0.24, 0.22, 0.2, 0.18][i]); g.lineWidth = i === 0 ? 1.1 : 0.8;
    traceLevel(g, d, cols, rows, step, mid * lv);
  });
  g.strokeStyle = alpha('#c9d2ff', 0.2); g.lineWidth = 0.8; g.beginPath();
  for (const [a, b] of l.links) {
    const p = l.stars[a], q = l.stars[b], len = Math.hypot(q.x - p.x, q.y - p.y);
    const ga = p.r + 2.5, gb = q.r + 2.5;
    if (len <= ga + gb) continue;
    const ux = (q.x - p.x) / len, uy = (q.y - p.y) / len;
    g.moveTo(p.x + ux * ga, p.y + uy * ga); g.lineTo(q.x - ux * gb, q.y - uy * gb);
  }
  g.stroke();
  for (const s of l.stars) {
    const b = 0.4 + Math.min(0.5, s.r * 0.16);
    if (s.r > 1.5) {
      const halo = g.createRadialGradient(s.x, s.y, 0, s.x, s.y, s.r * 4);
      halo.addColorStop(0, alpha('#aab6ff', 0.26)); halo.addColorStop(1, alpha('#aab6ff', 0));
      g.fillStyle = halo; g.fillRect(s.x - s.r * 4, s.y - s.r * 4, s.r * 8, s.r * 8);
    }
    g.fillStyle = alpha('#cdd6ff', b); g.beginPath(); g.arc(s.x, s.y, s.r, 0, 6.2832); g.fill();
  }
  // The brightest few get the four thin rays of a star atlas.
  const lead = l.stars.slice().sort((a, b) => b.r - a.r).slice(0, compact ? 4 : 11);
  for (const s of lead) {
    const len = s.r * (compact ? 4 : 5.5);
    for (const [dx, dy] of [[1, 0], [0, 1]]) {
      const ray = g.createLinearGradient(s.x - dx * len, s.y - dy * len, s.x + dx * len, s.y + dy * len);
      ray.addColorStop(0, alpha('#dfe5ff', 0)); ray.addColorStop(0.5, alpha('#dfe5ff', 0.75)); ray.addColorStop(1, alpha('#dfe5ff', 0));
      g.strokeStyle = ray; g.lineWidth = 0.9; g.beginPath(); g.moveTo(s.x - dx * len, s.y - dy * len); g.lineTo(s.x + dx * len, s.y + dy * len); g.stroke();
    }
  }
  return canvas;
}

/** The folder names, at full strength. @param {CanvasRenderingContext2D} g @param {import('./layout.js').Layout} l @param {Palette} c @param {string} font */
export function paintNames(g, l, c, font) {
  g.font = font; g.textBaseline = 'middle'; g.textAlign = 'left';
  for (const { label } of l.regions) if (label) inkText(g, label.dim + label.text, label.x, label.y + label.h / 2, c.dim, alpha(c.stage, 0.9));
}

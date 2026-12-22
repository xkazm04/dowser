// @ts-check
// Where everything on the field map sits. Pure and deterministic: the same files at the same size give the same picture,
// so a person learns the shape of a repository once. Folders become convex cells whose area follows what they hold
// (a power diagram), sub-folders become star clusters inside them, files become stars, the biggest nearest the middle.

/**
 * @typedef {[number, number]} Point
 * @typedef {{path: string, size: number, x: number, y: number, r: number, region: number}} Star
 * @typedef {{x: number, y: number, w: number, h: number}} Box
 * @typedef {{dir: string, name: string, count: number, x: number, y: number, poly: Point[], label?: Box & {text: string, dim: string}}} Region
 * @typedef {{w: number, h: number, regions: Region[], stars: Star[], links: [number, number][], byPath: Map<string, Star>}} Layout
 */

const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** A stable number in [0, 1) for a string. @param {string} s */
export function hash01(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  h ^= h >>> 15; h = Math.imul(h, 2246822507); h ^= h >>> 13;
  return (h >>> 0) / 4294967296;
}

/** What a file weighs on the map: a floor for every file, then its size, dampened. @param {number} bytes */
const weigh = (bytes) => 1 + Math.sqrt(Math.max(0, bytes)) / 90;

/**
 * Splits files into folders until there are about `target` groups; small siblings stay together under their parent.
 * @param {[string, number][]} files @param {string} base @param {number} target @param {number} minShare
 * @returns {{dir: string, files: [string, number][], weight: number}[]}
 */
export function groupFiles(files, base, target, minShare) {
  /** @param {[string, number][]} list */
  const total = (list) => list.reduce((n, f) => n + weigh(f[1]), 0);
  const all = total(files);
  let groups = [{ dir: base, files, weight: all, whole: false }];
  while (groups.length < target) {
    const next = groups.filter((g) => !g.whole).sort((a, b) => b.weight - a.weight || (a.dir < b.dir ? -1 : 1))[0];
    if (!next) break;
    /** @type {Map<string, [string, number][]>} */
    const kids = new Map();
    /** @type {[string, number][]} */
    const rest = [];
    const at = next.dir ? next.dir.length + 1 : 0;
    for (const f of next.files) {
      const slash = f[0].indexOf('/', at);
      if (slash < 0) { rest.push(f); continue; }
      const dir = f[0].slice(0, slash);
      const list = kids.get(dir);
      if (list) list.push(f); else kids.set(dir, [f]);
    }
    const big = [];
    for (const [dir, list] of kids) {
      const weight = total(list);
      if (weight >= all * minShare || (kids.size === 1 && !rest.length)) big.push({ dir, files: list, weight, whole: false });
      else rest.push(...list);
    }
    if (!big.length) { next.whole = true; continue; }
    groups = groups.filter((g) => g !== next).concat(big);
    if (rest.length) groups.push({ dir: next.dir, files: rest, weight: total(rest), whole: true });
  }
  return groups.sort((a, b) => (a.dir < b.dir ? -1 : a.dir > b.dir ? 1 : 0));
}

/** @param {Point[]} p */
export function polyArea(p) {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; }
  return Math.abs(a) / 2;
}
/** @param {Point[]} p @returns {Point} */
function centroid(p) {
  let a = 0, x = 0, y = 0;
  for (let i = 0; i < p.length; i++) {
    const q = p[(i + 1) % p.length], c = p[i][0] * q[1] - q[0] * p[i][1];
    a += c; x += (p[i][0] + q[0]) * c; y += (p[i][1] + q[1]) * c;
  }
  return Math.abs(a) < 1e-6 ? p[0] : [x / (3 * a), y / (3 * a)];
}
/** Keeps the side where nx*x + ny*y <= c. @param {Point[]} p @param {number} nx @param {number} ny @param {number} c @returns {Point[]} */
function clip(p, nx, ny, c) {
  /** @type {Point[]} */
  const out = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length], da = nx * a[0] + ny * a[1] - c, db = nx * b[0] + ny * b[1] - c;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}

/** First guess: an ordered binary treemap, so neighbours in the tree start as neighbours on the map. @param {number[]} weights @param {Box} box @returns {Point[]} */
function seedPoints(weights, box) {
  /** @type {Point[]} */
  const out = [];
  /** @param {number} from @param {number} to @param {Box} b */
  const cut = (from, to, b) => {
    if (to - from === 1) { out[from] = [b.x + b.w / 2, b.y + b.h / 2]; return; }
    const sum = weights.slice(from, to).reduce((n, v) => n + v, 0);
    let mid = from + 1, acc = weights[from];
    while (mid < to - 1 && acc + weights[mid] / 2 < sum / 2) acc += weights[mid++];
    const f = acc / sum;
    if (b.w >= b.h) { cut(from, mid, { ...b, w: b.w * f }); cut(mid, to, { ...b, x: b.x + b.w * f, w: b.w * (1 - f) }); }
    else { cut(from, mid, { ...b, h: b.h * f }); cut(mid, to, { ...b, y: b.y + b.h * f, h: b.h * (1 - f) }); }
  };
  if (weights.length) cut(0, weights.length, box);
  return out;
}

/** Convex cells inside `outer` whose areas follow `weights`. @param {number[]} weights @param {Point[]} outer @returns {{poly: Point[], at: Point}[]} */
export function powerCells(weights, outer) {
  const xs = outer.map((p) => p[0]), ys = outer.map((p) => p[1]);
  const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  if (weights.length === 1) return [{ poly: outer, at: centroid(outer) }];
  const at = seedPoints(weights, box), sum = weights.reduce((n, v) => n + v, 0), area = polyArea(outer);
  const goal = weights.map((v) => (v / sum) * area), pull = goal.map((g) => g / Math.PI);
  /** @type {Point[][]} */
  let polys = [];
  for (let step = 0; step < 60; step++) {
    polys = at.map((a, i) => {
      let p = outer;
      for (let j = 0; j < at.length && p.length; j++) {
        if (j === i) continue;
        const b = at[j];
        p = clip(p, 2 * (b[0] - a[0]), 2 * (b[1] - a[1]), b[0] ** 2 + b[1] ** 2 - a[0] ** 2 - a[1] ** 2 + pull[i] - pull[j]);
      }
      return p;
    });
    if (step === 59) break;
    polys.forEach((p, i) => {
      pull[i] += ((goal[i] - (p.length > 2 ? polyArea(p) : 0)) / Math.PI) * 0.6;
      if (p.length > 2 && step < 45) { const c = centroid(p); at[i] = [at[i][0] + (c[0] - at[i][0]) * 0.7, at[i][1] + (c[1] - at[i][1]) * 0.7]; }
    });
  }
  return polys.map((p, i) => (p.length > 2 ? { poly: p, at: centroid(p) } : { poly: [at[i], at[i], at[i]], at: at[i] }));
}

/** How far the edge of a convex shape is from `at` in a direction. @param {Point[]} poly @param {Point} at @param {number} dx @param {number} dy */
function reach(poly, at, dx, dy) {
  let best = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], ex = b[0] - a[0], ey = b[1] - a[1], den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((a[0] - at[0]) * ey - (a[1] - at[1]) * ex) / den, u = ((a[0] - at[0]) * dy - (a[1] - at[1]) * dx) / den;
    if (t > 0 && u >= -1e-6 && u <= 1 + 1e-6) best = Math.min(best, t);
  }
  return Number.isFinite(best) ? best : 0;
}

/** Moves every edge of a convex shape inwards. @param {Point[]} poly @param {number} by @returns {Point[]} */
function inset(poly, by) {
  const c = centroid(poly);
  let p = poly;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len < 1e-6) continue;
    let nx = (b[1] - a[1]) / len, ny = -(b[0] - a[0]) / len;
    if (nx * (c[0] - a[0]) + ny * (c[1] - a[1]) > 0) { nx = -nx; ny = -ny; }
    p = clip(p, nx, ny, nx * a[0] + ny * a[1] - by);
  }
  return p.length > 2 ? p : poly.map((q) => /** @type {Point} */ ([c[0] + (q[0] - c[0]) * 0.4, c[1] + (q[1] - c[1]) * 0.4]));
}

/** Pushes stars apart until none touch. @param {Star[]} stars @param {number} gap @param {Layout} l @param {number} pad */
function spread(stars, gap, l, pad) {
  const cell = 14;
  for (let step = 0; step < 14; step++) {
    /** @type {Map<number, number[]>} */
    const grid = new Map();
    stars.forEach((s, i) => { const k = Math.floor(s.x / cell) * 10007 + Math.floor(s.y / cell); const g = grid.get(k); if (g) g.push(i); else grid.set(k, [i]); });
    for (let i = 0; i < stars.length; i++) {
      const s = stars[i], gx = Math.floor(s.x / cell), gy = Math.floor(s.y / cell);
      for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) for (const j of grid.get((gx + ox) * 10007 + gy + oy) ?? []) {
        if (j <= i) continue;
        const o = stars[j], min = Math.min(cell, s.r + o.r + gap);
        let dx = o.x - s.x, dy = o.y - s.y, d = Math.hypot(dx, dy);
        if (d >= min) continue;
        if (d < 0.01) { const a = hash01(o.path) * 6.28; dx = Math.cos(a); dy = Math.sin(a); d = 1; }
        const push = (min - d) / 2 / d;
        s.x -= dx * push; s.y -= dy * push; o.x += dx * push; o.y += dy * push;
      }
    }
  }
  for (const s of stars) { s.x = Math.min(l.w - pad, Math.max(pad, s.x)); s.y = Math.min(l.h - pad, Math.max(pad, s.y)); }
}

/** The lines of one constellation: a shortest tree over its brightest stars. @param {number[]} ids @param {{x: number, y: number}[]} stars @returns {[number, number][]} */
export function shortestTree(ids, stars) {
  /** @type {[number, number][]} */
  const out = [];
  const inTree = ids.slice(0, 1), left = ids.slice(1);
  while (left.length) {
    let best = Infinity, from = 0, pick = 0;
    for (const a of inTree) for (let i = 0; i < left.length; i++) { const d = Math.hypot(stars[a].x - stars[left[i]].x, stars[a].y - stars[left[i]].y); if (d < best) { best = d; from = a; pick = i; } }
    out.push([from, left[pick]]);
    inTree.push(...left.splice(pick, 1));
  }
  return out;
}

/** @param {Box} a @param {Box} b @param {number} [gap] */
export const boxesTouch = (a, b, gap = 0) => a.x < b.x + b.w + gap && b.x < a.x + a.w + gap && a.y < b.y + b.h + gap && b.y < a.y + a.h + gap;

/** Folder names: just outside their stars, never over each other; a name with no free place is left out. @param {Layout} l @param {(text: string) => number} measure @param {number} pad @param {Box[]} keep */
function placeLabels(l, measure, pad, keep) {
  const taken = keep.slice();
  const order = l.regions.map((_, i) => i).sort((a, b) => l.regions[b].count - l.regions[a].count || a - b);
  for (const i of order) {
    const g = l.regions[i], own = l.stars.filter((s) => s.region === i);
    const parts = g.dir.split('/'), name = parts.pop() || 'top level';
    const longest = Math.max(90, Math.min(l.w * 0.3, 240));
    let dim = parts.length ? `${parts.join('/')}/` : '';
    if (measure(dim + name) > longest) dim = parts.length > 1 ? `…/${parts[parts.length - 1]}/` : dim;
    if (measure(dim + name) > longest) dim = '';
    const w = measure(dim + name) + 2, h = 14;
    if (!own.length) continue;
    const mx = own.reduce((n, s) => n + s.x, 0) / own.length;
    let best = Infinity;
    /** @type {Box | undefined} */
    let spot;
    for (const side of [-1, 1]) for (const shift of [0, -0.35, 0.35, -0.7, 0.7, -1, 1]) {
      const x = Math.min(l.w - pad - w, Math.max(pad, mx - w / 2 + shift * w));
      const under = own.filter((s) => s.x > x - 6 && s.x < x + w + 6);
      if (!under.length) continue;
      const y = side < 0 ? Math.min(...under.map((s) => s.y - s.r)) - 8 - h : Math.max(...under.map((s) => s.y + s.r)) + 7;
      const box = { x, y, w, h };
      if (y < pad - 8 || y + h > l.h - pad + 8 || taken.some((t) => boxesTouch(t, box, 6))) continue;
      const hits = l.stars.reduce((n, s) => n + (s.x > x - 2 && s.x < x + w + 2 && s.y > y - 2 && s.y < y + h + 2 ? 1 : 0), 0);
      const score = hits * 30 + Math.abs(shift) * 12 + (side > 0 ? 8 : 0);
      if (score < best) { best = score; spot = box; }
    }
    if (spot && best < 200) { g.label = { ...spot, text: name, dim }; taken.push(spot); }
  }
}

/**
 * @param {[string, number][]} files @param {number} w @param {number} h
 * @param {(text: string) => number} [measure] width of a folder name in px @param {Box[]} [keep] places no name may cover @returns {Layout}
 */
export function layoutField(files, w, h, measure = (t) => t.length * 6.3, keep = []) {
  /** @type {Layout} */
  const l = { w, h, regions: [], stars: [], links: [], byPath: new Map() };
  if (!files.length || w < 40 || h < 40) return l;
  const compact = w < 640, pad = compact ? 16 : 30;
  /** @type {Point[]} */
  const outer = [[pad, pad], [w - pad, pad], [w - pad, h - pad], [pad, h - pad]];
  const target = Math.max(1, Math.min(compact ? 7 : 15, Math.ceil(files.length / 5), Math.round((w * h) / (compact ? 15000 : 42000))));
  const groups = groupFiles(files, '', target, compact ? 0.05 : 0.022);
  // Star size follows how much room each file has, so 40 files and 1,500 both look composed.
  const room = Math.sqrt((w * h) / files.length), scale = Math.max(0.62, Math.min(1.7, room / 24));
  // A big folder gives some room to the small ones: they must still hold a name.
  const cells = powerCells(groups.map((g) => g.weight ** 0.8), outer);
  groups.forEach((g, gi) => {
    const cell = inset(cells[gi].poly, compact ? 7 : 15), at = centroid(cell);
    l.regions.push({ dir: g.dir, name: g.dir || 'top level', count: g.files.length, x: at[0], y: at[1], poly: cell });
    const clusters = groupFiles(g.files, g.dir, Math.max(1, Math.min(6, Math.round(g.files.length / 9))), 0.08);
    powerCells(clusters.map((c) => c.weight ** 0.9), cell).forEach((c, ci) => {
      const own = clusters[ci].files.slice().sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
      const turn = hash01(clusters[ci].dir + ci) * Math.PI * 2, first = l.stars.length;
      own.forEach(([path, size], k) => {
        const a = turn + k * GOLDEN + (hash01(path) - 0.5) * 0.9, dx = Math.cos(a), dy = Math.sin(a);
        const far = own.length === 1 ? 0 : ((k + 0.35) / own.length) ** 0.66 * (0.88 + hash01(`${path}#`) * 0.2);
        const d = Math.min(0.97, far) * reach(c.poly, c.at, dx, dy) * 0.9;
        const r = (0.6 + Math.min(2.3, (size / 15000) ** 0.72)) * scale;
        const star = { path, size, x: c.at[0] + dx * d, y: c.at[1] + dy * d, r, region: gi };
        l.stars.push(star); l.byPath.set(path, star);
      });
      const bright = own.map((_, k) => first + k).slice(0, Math.min(compact ? 5 : 8, Math.ceil(own.length * 0.5)));
      if (bright.length > 2) l.links.push(...shortestTree(bright, l.stars));
    });
  });
  spread(l.stars, 2.2 * scale, l, pad * 0.7);
  placeLabels(l, measure, compact ? 12 : 22, keep);
  return l;
}

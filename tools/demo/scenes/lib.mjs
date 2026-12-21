// @ts-check
// Shared stages for the demo scenes: a terminal window and a diff window, drawn with page.setContent so the recorder
// films them like any page. Both are labelled by the scene (a real run condensed, a live call, a real diff).
/// <reference lib="dom" />

const TERM_CSS = `
*{box-sizing:border-box}body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;
 background:radial-gradient(900px 520px at 50% 40%,#13284d 0%,#0a1630 50%,#050912 100%);font-family:"Segoe UI Variable Display","Segoe UI",system-ui}
#tag{color:#8ea3c4;font:500 14px/1 "Segoe UI Variable Display","Segoe UI",system-ui;letter-spacing:.06em;margin-bottom:14px;padding:7px 14px;border-radius:999px;background:rgba(255,255,255,.05)}
#win{width:1180px;height:660px;border-radius:14px;overflow:hidden;background:#0d1117;box-shadow:0 30px 80px rgba(0,0,0,.55),0 0 0 1px rgba(255,255,255,.08)}
#bar{height:40px;display:flex;align-items:center;gap:8px;padding:0 16px;background:#161b22;border-bottom:1px solid #222a35}
#bar i{width:12px;height:12px;border-radius:50%;display:block}#bar span{flex:1;text-align:center;color:#8b949e;font:500 14px/1 "Segoe UI Variable Display","Segoe UI",system-ui;margin-right:52px}
#t{padding:22px 28px;color:#c9d1d9;font:17px/1.6 "Cascadia Mono",Consolas,monospace;white-space:pre-wrap}
.p{color:#7ee787}.d{color:#8b949e}.a{color:#79c0ff}.w{color:#F5A524;font-weight:700}.b{font-weight:700;color:#fff}.ok{color:#7ee787}
.box{margin-top:10px;padding:14px 18px;border:1px solid #3d2f12;border-left:4px solid #F5A524;border-radius:8px;background:rgba(245,165,36,.06)}`;

/**
 * A terminal window: each line is typed (prompt lines), printed, or shown with a spinner that resolves to its result.
 * @param {any} d @param {string} tag @param {string} title
 * @param {{text: string, cls?: string, type?: boolean, spin?: number, done?: string, box?: boolean, wait?: number}[]} lines
 */
export async function terminal(d, tag, title, lines) {
  await d.page.setContent(`<html><head><style>${TERM_CSS}</style></head><body><div id="tag"></div><div id="win"><div id="bar">
    <i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i><span></span></div><div id="t"></div></div></body></html>`);
  await d.page.evaluate((/** @type {string[]} */ [a, b]) => {
    /** @type {HTMLElement} */ (document.getElementById('tag')).textContent = a;
    /** @type {HTMLElement} */ (document.querySelector('#bar span')).textContent = b;
  }, [tag, title]);
  for (const l of lines) {
    await d.page.evaluate((/** @type {any} */ l) => new Promise((done) => {
      const parent = l.box ? (document.querySelector('#t .box:last-child') ?? (() => { const b = document.createElement('div'); b.className = 'box'; document.getElementById('t')?.appendChild(b); return b; })()) : /** @type {HTMLElement} */ (document.getElementById('t'));
      const el = document.createElement('div');
      if (l.cls) el.className = l.cls;
      parent.appendChild(el);
      if (l.spin) {
        const f = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏';
        let i = 0;
        const id = setInterval(() => { el.textContent = `${f[i++ % f.length]} ${l.text}`; }, 80);
        setTimeout(() => {
          clearInterval(id);
          el.innerHTML = '';
          const ok = document.createElement('span'); ok.className = 'ok'; ok.textContent = '✓ ';
          const tx = document.createElement('span'); tx.textContent = `${l.text}`;
          const dn = document.createElement('span'); dn.className = 'b'; dn.textContent = l.done ? `  ${l.done}` : '';
          el.append(ok, tx, dn);
          done(undefined);
        }, l.spin);
        return;
      }
      if (!l.type) { el.textContent = l.text; done(undefined); return; }
      let i = 0;
      const tick = () => { el.textContent = l.text.slice(0, ++i); if (i < l.text.length) setTimeout(tick, 42); else done(undefined); };
      tick();
    }), l);
    await d.wait(l.wait ?? 500);
  }
}


const DIFF_CSS = `${TERM_CSS}
#t{font-size:15px;line-height:1.55;padding:18px 24px}
.f{color:#e6edf3;font-weight:700;margin:12px 0 4px;padding:6px 10px;border-radius:6px;background:#161b22}
.f:first-child{margin-top:0}.f small{color:#8b949e;font-weight:400;margin-left:10px}
.add{color:#aff5b4;background:rgba(46,160,67,.16)}.del{color:#ffdcd7;background:rgba(248,81,73,.16)}.ctx{color:#8b949e}
.add,.del,.ctx{padding:0 10px;border-radius:3px;white-space:pre-wrap}`;

/**
 * A unified diff in a window: each file's changed lines (and one line of context), or only its line counts when
 * the scene names it in `fold`.
 * @param {any} d @param {string} tag @param {string} title @param {string} diff @param {{fold?: Record<string, string>}} [o]
 */
export async function diffWindow(d, tag, title, diff, o = {}) {
  /** @type {{path: string, lines: string[]}[]} */
  const files = [];
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith('diff --git ')) files.push({ path: line.split(' b/')[1] ?? line, lines: [] });
    else if (files.length && !/^(index |--- |\+\+\+ |@@)/.test(line)) files[files.length - 1].lines.push(line);
  }
  const rows = [];
  for (const f of files) {
    const add = f.lines.filter((l) => l.startsWith('+')).length;
    const del = f.lines.filter((l) => l.startsWith('-')).length;
    const fold = Object.entries(o.fold ?? {}).find(([k]) => f.path.endsWith(k));
    rows.push({ cls: 'f', text: f.path, small: fold ? `+${add} −${del}  ${fold[1]}` : `+${add} −${del}`, path: f.path });
    if (fold) continue;
    f.lines.forEach((l, i) => {
      const changed = l.startsWith('+') || l.startsWith('-');
      const near = changed || f.lines[i - 1]?.match(/^[+-]/) || f.lines[i + 1]?.match(/^[+-]/);
      // a context line is there to place the change, so a long one (a whole paragraph) is cut short
      const text = !changed && l.length > 110 ? `${l.slice(0, 108)}…` : l || ' ';
      if (near) rows.push({ cls: l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : 'ctx', text, path: f.path });
    });
  }
  await d.page.setContent(`<html><head><style>${DIFF_CSS}</style></head><body><div id="tag"></div><div id="win"><div id="bar">
    <i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i><span></span></div><div id="t"></div></div></body></html>`);
  await d.page.evaluate((/** @type {any} */ [a, b, rs]) => {
    /** @type {HTMLElement} */ (document.getElementById('tag')).textContent = a;
    /** @type {HTMLElement} */ (document.querySelector('#bar span')).textContent = b;
    const t = /** @type {HTMLElement} */ (document.getElementById('t'));
    /** @type {HTMLElement | undefined} */
    let block;
    for (const r of rs) {
      // each file's rows sit in one block, data-path = the file, so a recorder can find a file's change on screen
      if (r.cls === 'f') { block = document.createElement('div'); block.className = 'fb'; block.dataset.path = r.path; t.appendChild(block); }
      const el = document.createElement('div');
      el.className = r.cls;
      el.textContent = r.text;
      if (r.small) { const s = document.createElement('small'); s.textContent = r.small; el.appendChild(s); }
      (block ?? t).appendChild(el);
    }
  }, [tag, title, rows]);
}

// @ts-check
// Draws the stand-in Jira pages from /stage/data.json: the ticket's words and comments are the ones the run and the app's own
// code produced; the frames hold the app's real surfaces.
/// <reference lib="dom" />
const q = new URLSearchParams(location.search);
const MARK = '<svg viewBox="0 0 24 24" width="18" height="18"><path d="M12 22V12M12 12 5 3M12 12l7-9" fill="none" stroke="#8a7bff" stroke-width="2.4" stroke-linecap="round"/><circle cx="12" cy="20" r="2.4" fill="#b14bff"/></svg>';
const esc = (/** @type {unknown} */ s) => String(s).replace(/[&<>"]/g, (c) => /** @type {any} */ ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
/** @param {any} n @returns {string} */
function adf(n) {
  const kids = () => (n.content ?? []).map(adf).join('');
  switch (n.type) {
    case 'text': return (n.marks ?? []).reduce((/** @type {string} */ t, /** @type {any} */ m) => (m.type === 'strong' ? `<b>${t}</b>` : m.type === 'em' ? `<i>${t}</i>` : m.type === 'code' ? `<code>${t}</code>` : m.type === 'link' ? `<a href="#">${t}</a>` : t), esc(n.text));
    case 'paragraph': return `<p>${kids()}</p>`;
    case 'heading': return `<p><b>${kids()}</b></p>`;
    case 'codeBlock': return `<pre>${kids()}</pre>`;
    case 'bulletList': return `<ul>${kids()}</ul>`;
    case 'orderedList': return `<ol>${kids()}</ol>`;
    case 'listItem': return `<li>${kids()}</li>`;
    case 'hardBreak': return '<br>';
    default: return kids();
  }
}
const frame = (/** @type {string} */ hash, /** @type {number} */ h) => `<iframe src="/index.html#${hash}&mode=dark" style="height:${h}px"></iframe>`;
const TOP = '<div class="top"><span class="sq"></span><b>Jira</b><div class="find">Search</div><span class="dot"></span></div>';
const d = await (await fetch('/stage/data.json')).json();
if (document.body.dataset.page === 'issue') {
  const key = q.get('key') ?? '', t = d.issues[key];
  if (!t) throw new Error(`no issue ${key}`);
  const said = t.comments.map((/** @type {any} */ c) => `<div class="said"><span class="av">${MARK}</span><div><div class="who">Dowser<span>Just now</span></div><div class="doc" id="comment">${adf(c.body)}</div></div></div>`).join('');
  document.body.innerHTML = `${TOP}<div class="cols"><div class="main"><div class="crumb">Projects / ${esc(d.project)} / ${esc(key)}</div><h1>${esc(t.summary)}</h1>
    ${said ? '' : ''}<h2>Description</h2><div class="doc ${said ? 'short' : 'short short--open'}" id="ask">${adf(t.description)}</div>${said ? `<h2>Comments</h2>${said}` : ''}</div>
    <div class="side"><div class="row" style="justify-content:space-between"><span class="state ${t.status.category === 'done' ? 'done' : ''}">${esc(t.status.name)}</span><span class="btn" id="more">•••</span>
      <div class="menu" id="menu" hidden><div>Add flag</div><div>Copy link</div><div>Move</div><hr><div class="own" id="own">${MARK}Check against the code</div></div></div>
    ${q.has('bare') ? '' : `<div class="box" id="panel"><header>${MARK}Dowser</header><div style="padding:12px">${q.has('panel') ? frame(`issue-check&issue=${key}`, 400) : '<div style="color:#96999e">Checked against the code</div>'}</div></div>`}
    <div class="box"><header>Details</header><dl><dt>Assignee</dt><dd>Unassigned</dd><dt>Priority</dt><dd>Medium</dd></dl></div></div></div>
    ${q.has('modal') ? `<div class="shade" id="shade" hidden><div class="modal">${frame(`check-action&issue=${key}`, 566)}</div></div>` : ''}`;
  document.getElementById('more')?.addEventListener('click', () => { const m = document.getElementById('menu'); if (m) m.hidden = false; });
  document.getElementById('own')?.addEventListener('click', () => { const m = document.getElementById('menu'), s = document.getElementById('shade'); if (m) m.hidden = true; if (s) s.hidden = false; });
} else {
  document.body.innerHTML = `${TOP}<div class="dash"><div class="crumb">Dashboards</div><h1>Team dashboard</h1><div class="grid"><div class="box" id="gadget"><header>${MARK}Dowser backlog check</header><div style="padding:14px">${frame('gadget', 262)}</div></div>
    <div class="box"><header>Assigned to me</header>${[82, 64, 74, 52, 68].map((w) => `<div class="ghost" style="width:${w}%"></div>`).join('')}</div></div></div>`;
}
document.body.dataset.ready = '1';
export {};

// Fixture answers for Dowser's surfaces inside an issue and on a dashboard (routes/presence): #issue-check,
// #check-action and #gadget. Development only, like bridge.js. Invented data about an invented shop.
//
//   &check=<state>   issue surfaces: built (default of #issue-check) | contradicted | real | unclear | none (default of
//                    #check-action) | norepo | running | failed (the last run failed) | applied
//                    gadget: done (default) | none | running | failed | partial | real (nothing stale) | one
//   &ends=<how>      how a check started here ends: built (default) | contradicted | real | unclear | failed | stalled
//   &start=<code>    audit.check refuses: quota | busy | notfound
//   &fast            events come five times faster
const REPO = 'acme/shop';
const REPO_URL = 'https://github.com/acme/shop';
const SHA = '3f2a1bc9d04e5f60718293a4b5c6d7e8f9012345';
const ago = (/** @type {number} */ min) => new Date(Date.now() - min * 60_000).toISOString();
const surface = () => (location.hash.slice(1).match(/^[a-z-]+/) ?? [''])[0];

const TITLE = 'Explain shipping costs before the payment step';
const DESCRIPTION = { type: 'doc', version: 1, content: [
  { type: 'paragraph', content: [{ type: 'text', text: 'Shoppers see the shipping cost for the first time on the last step. Support gets about ten tickets a week that call it a surprise.' }] },
  { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'What we want' }] },
  { type: 'bulletList', content: ['Show the shipping cost in the order summary, before payment.', 'Say why it costs that much: weight, zone or carrier.', 'Update it when the address changes.']
    .map((text) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] })) },
] };

/** @type {Record<string, {verdict: string, confidence: string, headline: string, quotes: {path: string, line: number, text: string}[], struck?: number}>} */
const ANSWERS = {
  built: { verdict: 'built', confidence: 'high', struck: 1, headline: 'The order summary already shows the shipping cost and its reason before payment.', quotes: [
    { path: 'src/checkout/summary/ShippingLine.tsx', line: 18, text: "      <dt>Shipping to {zone.name}</dt>\n      <dd>{money(quote.cost)}</dd>\n      <dd className=\"why\">{quote.reason}</dd>" },
    { path: 'src/checkout/steps.ts', line: 9, text: "const STEPS = ['cart', 'address', 'shipping', 'payment'];" },
  ] },
  contradicted: { verdict: 'contradicted', confidence: 'high', headline: 'The ticket says shipping is the last step. In the code, payment is.', quotes: [
    { path: 'src/checkout/steps.ts', line: 9, text: "const STEPS = ['cart', 'address', 'shipping', 'payment'];" },
  ] },
  real: { verdict: 'real', confidence: 'medium', headline: 'Shipping is still worked out only after the card is charged.', quotes: [
    { path: 'src/checkout/pay.ts', line: 61, text: '  const charge = await charges.create(cart.total);\n  const shipping = await quoteShipping(cart, address);' },
  ] },
  unclear: { verdict: 'unclear', confidence: 'low', struck: 2, headline: 'The checkout screens are not in this repository.', quotes: [] },
};

const FILES = (() => {
  const tree = { 'src/checkout': ['steps', 'pay', 'cart', 'address', 'coupon', 'tax', 'totals', 'session'], 'src/checkout/summary': ['ShippingLine', 'OrderSummary', 'TaxLine', 'TotalLine'],
    'src/shipping': ['zones', 'carriers', 'quote', 'labels', 'tracking', 'weights'], 'src/catalog': ['price', 'product', 'search', 'filters', 'stock', 'variants', 'images'],
    'src/orders': ['create', 'refund', 'export', 'history', 'invoice', 'status'], 'src/admin': ['import', 'users', 'roles', 'audit', 'reports', 'settings', 'webhooks'],
    'src/ui': ['Button', 'Field', 'Dialog', 'Table', 'Toast', 'Tabs', 'Menu', 'Avatar', 'Badge'], 'src/email': ['receipt', 'shipped', 'welcome', 'reset'], 'src/lib': ['money', 'dates', 'http', 'log', 'retry', 'cache', 'ids'],
    'test/checkout': ['steps.test', 'pay.test', 'totals.test', 'coupon.test'], 'test/shipping': ['zones.test', 'quote.test'], 'docs': ['checkout', 'shipping', 'api', 'setup'], 'scripts': ['seed', 'release', 'migrate'] };
  /** @type {[string, number][]} */
  const out = [];
  for (const [dir, names] of Object.entries(tree)) for (const n of names) {
    const ext = dir === 'docs' ? 'md' : /^[A-Z]/.test(n) ? 'tsx' : 'ts';
    out.push([`${dir}/${n}.${ext}`, 700 + ((n.length * 7919 + dir.length * 104729) % 17) * 620]);
  }
  return out;
})();

/** The events of a one-ticket check. @param {string} key @param {string} ends */
function script(key, ends) {
  const a = ANSWERS[ends] ?? ANSWERS.built;
  const by = { agent: 1, key };
  /** @type {[number, string, any][]} */
  const s = [
    [250, 'run.started', { repo: REPO, ref: SHA, tickets: [{ key, title: TITLE }] }],
    [1300, 'repo.mapped', { files: FILES, total_files: FILES.length }],
    [1700, 'ticket.assigned', by],
    [2900, 'code.searched', { ...by, query: 'shipping cost', hits: 7, paths: ['src/shipping/quote.ts', 'src/checkout/pay.ts', 'src/checkout/summary/ShippingLine.tsx', 'docs/shipping.md'] }],
    [4300, 'code.read', { ...by, path: 'src/checkout/pay.ts', from: 1, to: 96 }],
  ];
  if (ends === 'stalled') return s;
  if (ends === 'failed') { s.push([6200, 'run.failed', { code: 'unavailable', message: 'GitHub stopped answering while the code was read.' }]); return s; }
  s.push([5900, 'code.read', { ...by, path: 'src/checkout/summary/ShippingLine.tsx', from: 1, to: 44 }],
    [7300, 'code.searched', { ...by, query: 'STEPS', hits: 3, paths: ['src/checkout/steps.ts', 'test/checkout/steps.test.ts'] }],
    [8500, 'code.read', { ...by, path: 'src/checkout/steps.ts', from: 1, to: 40 }]);
  let t = 9900;
  if (a.struck) s.push([t, 'quote.checked', { ...by, path: 'src/checkout/steps.ts', line: 14, held: false, text: 'showShippingBeforePayment: true,' }]);
  for (const q of a.quotes) s.push([t += 1100, 'quote.checked', { ...by, path: q.path, line: q.line, held: true, text: q.text }]);
  const counts = { built: 0, contradicted: 0, real: 0, unclear: 0, [a.verdict]: 1 };
  s.push([t += 1200, 'ticket.verdict', { ...by, verdict: a.verdict, confidence: a.confidence, headline: a.headline, quotes: a.quotes }],
    [t + 400, 'run.finished', { counts, gaps: 0, usage: { input: 21400, output: 900, cost_usd: 0.013 }, ms: t + 400 }]);
  return s;
}

/** The whole-backlog check behind the gadget. @param {string} how */
function backlog(how) {
  const mix = how === 'real' ? { real: 21, unclear: 2 } : how === 'one' ? { built: 1, real: 6 } : how === 'running' ? { built: 5, contradicted: 1, real: 5 } : how === 'partial' ? { built: 7, contradicted: 2, real: 6, unclear: 1 } : { built: 9, contradicted: 3, real: 8, unclear: 3 };
  const total = how === 'one' ? 7 : 23;
  /** @type {any[]} */
  const items = [];
  for (const [verdict, n] of Object.entries(mix)) for (let i = 0; i < n; i++) {
    const [path] = FILES[(items.length * 11 + 3) % FILES.length];
    items.push({ key: `SHOP-${items.length + 101}`, title: `Ticket ${items.length + 1}`, verdict, confidence: 'high', headline: 'Fixture verdict.', quotes: [{ path, line: 12, text: 'fixture line' }] });
  }
  while (items.length < total) items.push({ key: `SHOP-${items.length + 101}`, title: `Ticket ${items.length + 1}` });
  return items;
}

/** @type {{id: string, at: number, key: string, ends: string} | undefined} */
let started;
const LOADED = Date.now();

/**
 * The answer for one of these surfaces, or undefined when the call is another surface's.
 * @param {string} key @param {any} payload @param {URLSearchParams} params @returns {any}
 */
export function presenceFixture(key, payload, params) {
  const s = surface();
  if (s !== 'issue-check' && s !== 'check-action' && s !== 'gadget') return undefined;
  const speed = params.has('fast') ? 5 : 1;
  const state = params.get('check') ?? (s === 'gadget' ? 'done' : s === 'issue-check' ? 'built' : 'none');
  const ends = params.get('ends') ?? 'built';
  const run = (/** @type {any} */ more) => ({ source: 'jira', jira_project: 'SHOP', repo: REPO, repo_url: REPO_URL, head_sha: SHA, status: 'done', started_at: ago(130), finished_at: ago(128), tickets: 1, ...more });
  const sent = (/** @type {[number, string, any][]} */ list, /** @type {number} */ after, /** @type {number} */ ms) => {
    const events = list.map(([at_ms, type, data], i) => ({ seq: i + 1, at_ms, type, data })).filter((e) => e.at_ms <= ms && e.seq > after);
    const last = list[list.length - 1];
    const over = ms >= last[0] && /^run\.f/.test(last[1]);
    return { events, status: over ? (last[1] === 'run.failed' ? 'failed' : 'done') : 'running', next: events.length ? events[events.length - 1].seq : after };
  };

  if (key === 'audit.latest') {
    if (state === 'none') return { items: [], gaps: [] };
    if (state === 'failed') return { run: run({ id: 'g-failed', status: 'failed', tickets: 23, error: { code: 'unavailable', message: 'GitHub stopped answering while the code was read.' } }), items: [], gaps: [] };
    const r = run({ id: `g-${state}`, tickets: state === 'one' ? 7 : 23, ...(state === 'running' ? { status: 'running', started_at: ago(1) } : {}) });
    if (state === 'running') delete r.finished_at;
    const items = backlog(state);
    if (state === 'done') for (const i of items.slice(0, 6)) i.applied = { as: 'close', at: ago(100) };
    return { run: r, items, gaps: [], ...(state === 'done' ? { backlog: { open: 340, checked: 23 } } : {}) };
  }
  if (key === 'audit.issue') {
    if (started) {
      const over = sent(script(started.key, started.ends), 0, (Date.now() - started.at) * speed).status;
      const a = ANSWERS[started.ends];
      if (over === 'running') return { repo_url: REPO_URL, item: { key: started.key, title: TITLE }, run: run({ id: started.id, status: over }) };
      if (over === 'done' && a) return { repo_url: REPO_URL, item: { key: started.key, title: TITLE, ...a }, run: run({ id: started.id, finished_at: ago(0) }) };
      // failed: as the server, the newest verdict before it still stands (below)
    }
    if (state === 'norepo') return {};
    if (state === 'none') return { repo_url: REPO_URL };
    if (state === 'failed') return { repo_url: REPO_URL, run: run({ id: 'i-failed', status: 'failed', error: { code: 'unavailable', message: 'GitHub stopped answering while the code was read.' } }) };
    if (state === 'running') {
      started = { id: 'i-running', at: LOADED - 4500 / speed, key: payload.issue_key ?? 'SHOP-101', ends };
      return { repo_url: REPO_URL, run: run({ id: 'i-running', status: 'running', started_at: new Date(started.at).toISOString() }) };
    }
    const a = ANSWERS[state] ?? ANSWERS.built;
    return { repo_url: REPO_URL, run: run({ id: 'i-done' }), item: { key: payload.issue_key ?? 'SHOP-101', title: TITLE, ...a, ...(state === 'applied' ? { applied: { as: 'close', at: ago(35) } } : {}) } };
  }
  if (key === 'audit.check') {
    const refuse = { quota: ['unavailable', "The live check has used this hour's budget. It is back at 14:00."], busy: ['unavailable', 'Another check is running on this site. Try again in a minute.'],
      notfound: ['bad-input', 'GitHub has no public repository at that address.'] }[params.get('start') ?? ''];
    if (refuse) throw { error: refuse[0], message: refuse[1] };
    started = { id: `i-${Date.now()}`, at: Date.now(), key: payload.issue_key ?? 'SHOP-101', ends };
    return { run_id: started.id };
  }
  if (key === 'audit.events') {
    if (started && payload.run_id === started.id) return sent(script(started.key, started.ends), payload.after, (Date.now() - started.at) * speed);
    if (payload.run_id === 'i-done') return sent(script('SHOP-101', ANSWERS[state] ? state : 'built'), payload.after, Infinity);
    if (/^g-/.test(payload.run_id)) {
      const items = backlog(state).filter((i) => i.verdict);
      const by = (/** @type {number} */ i) => (i % 4) + 1;
      return sent([[0, 'run.started', { repo: REPO, ref: SHA, tickets: items.map(({ key: k, title }) => ({ key: k, title })) }], [1, 'repo.mapped', { files: FILES, total_files: FILES.length }],
        ...items.flatMap((i, n) => /** @type {[number, string, any][]} */ ([[2, 'code.read', { agent: by(n), key: i.key, path: i.quotes[0].path, from: 1, to: 60 }],
          [3, 'ticket.verdict', { agent: by(n), key: i.key, verdict: i.verdict, confidence: i.confidence, headline: i.headline, quotes: i.quotes }]])),
        [4, 'run.finished', { counts: { built: 0, contradicted: 0, real: 0, unclear: 0 }, gaps: 0, usage: { input: 1, output: 1, cost_usd: 0.1 }, ms: 90_000 }]], payload.after, Infinity);
    }
  }
  return undefined;
}

/** Jira's answer for the issue's own text (`requestJira` in the bridge). @param {string} _path */
export async function requestJira(_path) {
  await new Promise((r) => setTimeout(r, 250));
  return { ok: true, status: 200, json: async () => ({ fields: { summary: TITLE, description: DESCRIPTION } }) };
}

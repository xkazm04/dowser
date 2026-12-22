// @ts-check
// The backlog check's fixture answers (`audit.*`, forge/src/core/audit/types.mjs AuditContract): one scripted run over a
// believable shop, driven by the clock, so the page polls it exactly as it polls the server. Development only: no build
// that Forge serves contains this file.
//
// Hash conditions (all optional):
//   &run=running      a check that started 16 s ago (the page picks it up again, as after a reload)
//   &run=done         the finished check                      &run=allreal   finished, every ticket still real
//   &run=partial      finished on its budget, 15 of 23 checked &run=zero     finished, the project had no open ticket
//   &run=quiet        running, but nothing new for 50 s        &run=stalled  stopped after 12 of 23 (code `stalled`)
//   &run=real         the real recording's data as this site's own finished check
//   &run=failed | missing | toolarge   failed before the first verdict
//   &live=quota | busy | site-limit | unavailable   the live check is not offered, and why (busy: a run to watch)
//   &noprojects       no Jira project to pick                  &canclose     closing is offered (else comment only)
//   &next=<mode>      a run started with the button takes this course (any &run value); the Operations project has no
//                     open ticket, so its check does not start
//   &speed=<n>        a started run plays n times faster       &norecording  the recorded run is absent
//   &recording=real   the player plays the real recording instead of the scripted one
//   &gaps=<n>             only the first n gaps of the finished run (0 = none)
//   &backlog=all | none   every open ticket is checked | Jira gave no count (else 23 of 340)
//   &github=ok | empty | missing | limit | offline   what api.github.com answers (stubbed here, never called)
// A run started with the button survives a reload of the tab (sessionStorage), as the stored run does on the server.

import real from '../replay/recorded-run.json';
import { EXAMPLE_REPO, isExample } from '../replay/example.js';
import { claimOf } from '../../../../src/core/audit/text.mjs';
import { presenceFixture } from './presence-fixture.js';

/**
 * @typedef {import('../../../../src/core/audit/types.mjs').AuditEvent} AuditEvent
 * @typedef {import('../../../../src/core/audit/types.mjs').Verdict} Verdict
 * @typedef {import('../../../../src/core/audit/types.mjs').Run} Run
 * @typedef {import('../../../../src/core/audit/types.mjs').Gap} Gap
 * @typedef {{key: string, title: string, body: string, verdict: Verdict, confidence: 'high' | 'medium' | 'low', headline: string,
 *   search: string, reads: string[], quotes: [string, number, string][], struck?: [string, number, string][]}} Scripted
 */

const REPO = 'acme/shop';
const SHA = '7c1e9a4d0b52f6e83a917c40d2be5f1866a3c9d7';

/** @type {Scripted[]} */
const SCRIPT = [
  { key: 'SHOP-74', title: 'Warn before a saved card expires', verdict: 'real', confidence: 'high', search: 'expires',
    body: 'Saved cards expire silently and the next order fails. Email the customer 30 days before the expiry date.',
    headline: 'Expiry dates are stored, but nothing reads them to send a warning.',
    reads: ['services/payments/src/cards.ts', 'services/notifications/src/templates.ts'], quotes: [['services/payments/src/cards.ts', 19, '  exp_month: number; exp_year: number;']] },
  { key: 'SHOP-12', title: 'Keep the cart when a shopper signs in on another device', verdict: 'built', confidence: 'high', search: 'mergeCarts',
    body: 'A shopper fills a cart as a guest, signs in on their phone, and the cart is empty. Merge the guest cart into the account cart at sign-in, and keep the higher quantity when both have the same product.',
    headline: 'Sign-in merges the guest cart into the account cart and keeps the higher quantity.',
    reads: ['services/cart/src/merge.ts', 'apps/web/src/account/sign-in.tsx'],
    quotes: [['services/cart/src/merge.ts', 41, 'export async function mergeCarts(guest: Cart, account: Cart): Promise<Cart> {'], ['services/cart/src/merge.ts', 47, '    qty: Math.max(line.qty, existing?.qty ?? 0),'], ['apps/web/src/account/sign-in.tsx', 63, '  if (guestCart) await mergeCarts(guestCart, session.cart);']] },
  { key: 'SHOP-57', title: 'Checkout calls the tax service twice on every page', verdict: 'contradicted', confidence: 'medium', search: 'taxClient.quote',
    body: 'Opening checkout sends two identical requests to the tax service. We pay per call, so remove the second one.',
    headline: 'The tax quote is cached per cart, so checkout makes one call, not two.',
    reads: ['services/checkout/src/totals.ts', 'services/checkout/src/tax.ts'],
    quotes: [['services/checkout/src/tax.ts', 28, 'const quoteFor = memoizeByCart((cart: Cart) => taxClient.quote(cart));'], ['services/checkout/src/totals.ts', 52, '  const tax = await quoteFor(cart);']] },
  { key: 'SHOP-18', title: 'Show the delivery date on the order confirmation', verdict: 'real', confidence: 'high', search: 'delivery_date',
    body: 'Customers write to support to ask when the parcel arrives. Show the carrier estimate on the confirmation page and in the email.',
    headline: 'The carrier estimate is saved on the order, but the confirmation page never shows it.',
    reads: ['apps/web/src/checkout/confirmation.tsx', 'services/orders/src/order.ts'], quotes: [['services/orders/src/order.ts', 33, '  delivery_estimate?: string;']] },
  { key: 'SHOP-21', title: 'Retry a failed card payment', verdict: 'built', confidence: 'high', search: 'retry',
    body: 'When the card provider times out we lose the order. Try again a few times with growing pauses before the order is cancelled.',
    headline: 'A failed charge is queued again after 30 seconds, 5 minutes and an hour.',
    reads: ['services/payments/src/charge.ts', 'services/payments/src/retry.ts'],
    struck: [['services/payments/src/charge.ts', 88, 'await retryCharge(order, { attempts: 5 });']],
    quotes: [['services/payments/src/retry.ts', 17, 'const DELAYS_MS = [30_000, 300_000, 3_600_000];'], ['services/payments/src/retry.ts', 33, '  if (attempt < DELAYS_MS.length) await queue.push({ charge, attempt: attempt + 1 }, DELAYS_MS[attempt]);']] },
  { key: 'SHOP-66', title: 'Make the home page faster', verdict: 'unclear', confidence: 'low', search: 'prefetch',
    body: 'The home page feels slow.', headline: 'The ticket names no measure, so the code cannot settle it.', reads: ['apps/web/src/home/page.tsx', 'apps/web/next.config.ts'], quotes: [] },
  { key: 'SHOP-24', title: 'Let customers download an invoice as a PDF', verdict: 'built', confidence: 'high', search: 'invoice',
    body: 'Business customers need a PDF invoice for every order, from the order page.',
    headline: 'The order page links to a PDF invoice, and the route renders it.',
    reads: ['services/orders/src/invoice.ts', 'apps/web/src/account/order.tsx'],
    quotes: [['services/orders/src/invoice.ts', 24, "router.get('/orders/:id/invoice.pdf', requireOwner, async (req, res) => {"], ['apps/web/src/account/order.tsx', 91, '  <DownloadLink href={`/orders/${order.id}/invoice.pdf`}>Download invoice</DownloadLink>']] },
  { key: 'SHOP-35', title: 'Take gift cards at checkout', verdict: 'real', confidence: 'high', search: 'gift',
    body: 'Sell gift cards and accept them as payment for part or all of an order.', headline: 'No gift card type, table or payment method exists in the code.',
    reads: ['services/checkout/src/methods.ts', 'services/payments/src/charge.ts'], quotes: [['services/checkout/src/methods.ts', 9, "export type Method = 'card' | 'transfer' | 'cash_on_delivery';"]] },
  { key: 'SHOP-29', title: 'Raise the sign-in timeout from 15 to 30 minutes', verdict: 'contradicted', confidence: 'high', search: 'SESSION_TTL',
    body: 'People are signed out after 15 minutes, in the middle of an order. Raise the limit to 30 minutes.',
    headline: 'A session already lasts 60 minutes; there is no 15-minute limit to raise.',
    reads: ['packages/auth/src/session.ts', 'packages/auth/src/config.ts'],
    struck: [['packages/auth/src/config.ts', 12, 'sessionTimeoutMinutes: 15,']],
    quotes: [['packages/auth/src/session.ts', 8, 'export const SESSION_TTL_MIN = 60;'], ['packages/auth/src/session.ts', 36, '  cookie.maxAge = SESSION_TTL_MIN * 60;']] },
  { key: 'SHOP-33', title: 'Limit repeated sign-in attempts', verdict: 'built', confidence: 'high', search: 'rateLimit',
    body: 'Someone is guessing passwords. Lock an address out for a while after several failed attempts.',
    headline: 'Ten failed attempts from one address lock sign-in for 15 minutes.',
    reads: ['packages/auth/src/limits.ts', 'packages/auth/src/sign-in.ts'],
    quotes: [['packages/auth/src/limits.ts', 11, 'export const signInLimit = rateLimit({ windowMs: 15 * MINUTE, max: 10, key: byAddress });'], ['packages/auth/src/sign-in.ts', 20, "router.post('/sign-in', signInLimit, async (req, res) => {"]] },
  { key: 'SHOP-44', title: 'Show stock per warehouse on the product page', verdict: 'real', confidence: 'medium', search: 'warehouse',
    body: 'Shoppers who collect in person need to know which warehouse has the product.', headline: 'Stock is counted per warehouse, but the product page only gets the total.',
    reads: ['services/inventory/src/stock.ts', 'apps/web/src/catalog/product.tsx'], quotes: [['services/inventory/src/stock.ts', 57, '  return rows.reduce((sum, r) => sum + r.on_hand, 0);']] },
  { key: 'SHOP-37', title: 'Dark mode for the account pages', verdict: 'built', confidence: 'medium', search: 'color-scheme',
    body: 'The shop follows the system theme, but the account pages stay white.', headline: 'The account layout uses the same theme provider as the rest of the shop.',
    reads: ['apps/web/src/account/layout.tsx', 'packages/ui/src/theme.ts'], quotes: [['apps/web/src/account/layout.tsx', 14, '    <ThemeProvider follow="system">{children}</ThemeProvider>'], ['packages/ui/src/theme.ts', 30, "  dark: { surface: '#101214', text: '#E3E4E6', line: '#2C333A' },"]] },
  { key: 'SHOP-49', title: 'Let support staff issue a second refund', verdict: 'real', confidence: 'high', search: 'refund',
    body: 'When the first refund bounces, support has to ask a developer. Give them a button.', headline: 'A refund can be made once; the code rejects a second one on the same order.',
    reads: ['services/payments/src/refund.ts', 'apps/admin/src/orders/refund.tsx'], quotes: [['services/payments/src/refund.ts', 26, "  if (order.refunded_at) throw new Conflict('already refunded');"]] },
  { key: 'SHOP-40', title: 'Export orders to CSV from the back office', verdict: 'built', confidence: 'high', search: 'csv',
    body: 'Finance copies orders by hand every month. Add an export with the current filters.', headline: 'The orders list has an export that keeps the filters and streams a CSV file.',
    reads: ['apps/admin/src/orders/export.ts', 'apps/admin/src/orders/list.tsx'],
    quotes: [['apps/admin/src/orders/export.ts', 18, "  res.setHeader('content-disposition', `attachment; filename=\"orders-${today()}.csv\"`);"], ['apps/admin/src/orders/list.tsx', 76, '  <Button href={exportUrl(filters)}>Export CSV</Button>']] },
  { key: 'SHOP-55', title: 'Group order emails into one daily digest', verdict: 'real', confidence: 'high', search: 'digest',
    body: 'Shops with many orders get hundreds of emails. Offer one summary a day.', headline: 'Every order event sends its own email; there is no digest job.',
    reads: ['services/notifications/src/send.ts', 'services/notifications/src/jobs.ts'], quotes: [['services/notifications/src/send.ts', 22, '  for (const event of events) await mailer.send(render(event));']] },
  { key: 'SHOP-42', title: 'Fix the rounding of prices in yen', verdict: 'contradicted', confidence: 'medium', search: 'toFixed',
    body: 'Yen prices are rounded with toFixed(2) and show decimals that do not exist.', headline: 'Prices are whole minor units and yen has none, so no such rounding exists.',
    reads: ['packages/money/src/format.ts', 'packages/money/src/money.ts'],
    struck: [['packages/money/src/format.ts', 31, 'return amount.toFixed(2);']],
    quotes: [['packages/money/src/money.ts', 6, 'export type Money = { minor: bigint; currency: Currency };'], ['packages/money/src/format.ts', 22, '  JPY: { digits: 0, symbol: "¥" },']] },
  { key: 'SHOP-46', title: 'Block checkout when an item is out of stock', verdict: 'built', confidence: 'high', search: 'on_hand',
    body: 'Two people can buy the last item. Check the stock again when the order is placed.', headline: 'Placing an order reserves stock first and stops when there is not enough.',
    reads: ['services/checkout/src/place.ts', 'services/inventory/src/reserve.ts'],
    quotes: [['services/checkout/src/place.ts', 38, '  const held = await reserve(cart.lines);'], ['services/inventory/src/reserve.ts', 29, "  if (row.on_hand < line.qty) return { ok: false, reason: 'out-of-stock', sku: line.sku };"]] },
  { key: 'SHOP-61', title: 'Search by product code', verdict: 'real', confidence: 'high', search: 'sku',
    body: 'Trade customers search by product code and find nothing.', headline: 'The search index holds the name and description, but not the product code.',
    reads: ['services/search/src/index.ts', 'services/search/src/query.ts'], quotes: [['services/search/src/index.ts', 15, "const FIELDS = ['name', 'description', 'brand'];"]] },
  { key: 'SHOP-52', title: 'Arrow keys in the product gallery', verdict: 'built', confidence: 'high', search: 'ArrowRight',
    body: 'The gallery only works with a mouse. Support the arrow keys and Escape.', headline: 'The gallery handles the arrow keys and Escape, and moves focus with them.',
    reads: ['packages/ui/src/gallery.tsx', 'packages/ui/src/gallery.test.tsx'],
    quotes: [['packages/ui/src/gallery.tsx', 44, "    if (e.key === 'ArrowRight') move(1); else if (e.key === 'ArrowLeft') move(-1); else if (e.key === 'Escape') close();"]] },
  { key: 'SHOP-63', title: 'Add Polish translations', verdict: 'real', confidence: 'high', search: 'locales',
    body: 'We open in Poland in March.', headline: 'The shop has English, German and Czech; there is no Polish file.',
    reads: ['packages/i18n/src/locales.ts', 'packages/i18n/src/load.ts'], quotes: [['packages/i18n/src/locales.ts', 3, "export const LOCALES = ['en', 'de', 'cs'];"]] },
  { key: 'SHOP-58', title: 'Send a webhook when an order ships', verdict: 'built', confidence: 'high', search: 'order.shipped',
    body: 'Partners poll our API all day. Tell them when an order leaves the warehouse.', headline: 'Marking an order as shipped posts an order.shipped event to every subscriber.',
    reads: ['services/orders/src/webhooks.ts', 'services/orders/src/ship.ts'],
    quotes: [['services/orders/src/ship.ts', 47, "  await emit('order.shipped', { id: order.id, carrier, tracking });"], ['services/orders/src/webhooks.ts', 58, '  for (const s of await subscribers(topic)) await post(s.url, sign(body, s.secret));']] },
  { key: 'SHOP-70', title: 'Load the order history page by page', verdict: 'real', confidence: 'high', search: 'findOrders',
    body: 'Customers with hundreds of orders wait ten seconds for the page.', headline: 'The history loads every order at once, with no limit.',
    reads: ['apps/web/src/account/orders.tsx', 'services/orders/src/repository.ts'], quotes: [['services/orders/src/repository.ts', 71, '  return db.order.findMany({ where: { customer_id } });']] },
  { key: 'SHOP-71', title: 'Improve the welcome emails', verdict: 'unclear', confidence: 'low', search: 'welcome',
    body: 'Open rates are low. Make them better.', headline: 'A welcome email exists; the code cannot say if it is good enough.', reads: ['services/notifications/src/templates.ts'], quotes: [] },
];

/** @type {(Gap & {after: number})[]} */
const GAPS = [
  { after: 0, title: 'Send a webhook again when the partner is down', why: 'A failed delivery is dropped without a trace, so a partner that is down for a minute never hears about the order.', path: 'services/orders/src/webhooks.ts', line: 61, quote: '  } catch { /* the partner is down */ }', lens: 'opportunity' },
  { after: 900, title: 'Let users recover from a declined card payment', why: 'A declined card ends in a general error page and the cart is lost.', path: 'services/payments/src/charge.ts', line: 74, quote: "  if (res.declined) return redirect('/error');", lens: 'opportunity', ref: 'DW-14' },
  { after: 1700, title: 'Upgrade the image library with a known decoder overflow', why: 'Product photos are uploads, and the pinned version has a published fault in its PNG decoder.', path: 'package.json', line: 41, quote: '    "sharp": "0.32.5",', lens: 'security-cra', ref: 'DW-6' },
];

/** The repository's files: the ones the script names, plus the rest of a believable monorepo. @returns {[string, number][]} */
function files() {
  const named = new Set([...SCRIPT.flatMap((t) => [...t.reads, ...t.quotes.map((q) => q[0])]), ...GAPS.map((g) => g.path)]);
  const parts = {
    'apps/web/src': [['home', 'cart', 'checkout', 'account', 'catalog', 'search', 'help'], ['page', 'layout', 'hooks', 'state', 'actions', 'styles', 'form', 'list', 'empty', 'summary'], 'tsx'],
    'apps/admin/src': [['orders', 'products', 'customers', 'reports', 'settings'], ['page', 'table', 'filters', 'dialog', 'actions', 'columns'], 'tsx'],
    services: [['orders/src', 'payments/src', 'inventory/src', 'notifications/src', 'checkout/src', 'cart/src', 'search/src'], ['server', 'routes', 'repository', 'events', 'config', 'errors', 'metrics', 'worker', 'schema', 'client'], 'ts'],
    packages: [['ui/src', 'auth/src', 'money/src', 'i18n/src', 'testing/src'], ['button', 'dialog', 'table', 'tokens', 'types', 'helpers', 'parse', 'icons'], 'ts'],
    'db/migrations': [['2024', '2025', '2026'], ['01-orders', '02-stock', '03-cards', '04-refunds', '05-search', '06-webhooks', '07-locales'], 'sql'],
    docs: [['guides', 'runbooks', 'decisions'], ['checkout', 'payments', 'on-call', 'release', 'backups', 'search'], 'md'],
  };
  for (const [root, [dirs, names, ext]] of /** @type {[string, [string[], string[], string]][]} */ (Object.entries(parts))) {
    for (const d of dirs) for (const n of names) named.add(`${root}/${d}/${n}.${ext}`);
  }
  for (const f of ['README.md', 'turbo.json', 'tsconfig.json', '.github/workflows/ci.yml', '.github/workflows/release.yml', 'infra/main.tf', 'infra/queues.tf', 'infra/cdn.tf']) named.add(f);
  return [...named].sort().map((p) => [p, 600 + (hash(p) % 97) * (hash(`${p}~`) % 7 === 0 ? 420 : 110)]);
}
/** @param {string} s */
function hash(s) { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; }
const FILES = files();

/** @param {{key: string}[] | undefined} sent */
const fromExample = (sent) => Boolean(sent?.length) && isExample({ source: 'github', repo: EXAMPLE_REPO }, sent);
/** The recorded events of these tickets alone: what a check of the example looks like. @param {{key: string}[]} sent @returns {AuditEvent[]} */
function exampleEvents(sent) {
  const mine = (/** @type {string} */ key) => sent.some((t) => t.key === key);
  const list = real.items.filter((i) => mine(i.key));
  return /** @type {any} */ (real.events.filter((/** @type {any} */ e) => !e.data.key || mine(e.data.key)).map((/** @type {any} */ e, i) => ({
    ...e, seq: i + 1, data: e.type === 'run.started' ? { ...e.data, tickets: e.data.tickets.filter((/** @type {any} */ t) => mine(t.key)) } : e.type === 'run.finished' ? { ...e.data, counts: counts(/** @type {any} */ (list)) } : e.data,
  })));
}

/** @param {{key: string, title: string}[] | undefined} sent @param {string} mode @returns {Scripted[]} */
function scripted(sent, mode) {
  if (fromExample(sent)) return /** @type {any} */ (real.items.filter((i) => sent?.some((t) => t.key === i.key)));
  let list = sent ? sent.map((t, i) => ({ ...SCRIPT[i % SCRIPT.length], ...t })) : SCRIPT;
  if (mode === 'zero') list = [];
  if (mode === 'allreal') list = list.filter((t) => t.verdict === 'real');
  return /** @type {Scripted[]} */ (list);
}

/** How many tickets a mode checks before it ends. @type {Record<string, number>} */
const CHECKED = { partial: 15, stalled: 12, quiet: 12, failed: 0, missing: 0, toolarge: 0 };
const FAILURE = {
  failed: ['unavailable', 'GitHub stopped answering while the repository was downloading.'],
  missing: ['not-found', 'There is no public repository at github.com/acme/shop.'],
  toolarge: ['too-large', 'This repository is larger than 60 MB, the most one check can read.'],
};

/**
 * The run's events, four agents side by side, in time order.
 * @param {Scripted[]} tickets @param {string} mode @param {string} repo @returns {AuditEvent[]}
 */
function play(tickets, mode, repo) {
  /** @type {{at: number, type: string, data: any}[]} */
  const out = [{ at: 0, type: 'run.started', data: { repo, ref: 'HEAD', tickets: tickets.map(({ key, title }) => ({ key, title })) } }];
  const fail = FAILURE[mode];
  if (fail) out.push({ at: 1800, type: 'run.failed', data: { code: fail[0], message: fail[1] } });
  else {
    out.push({ at: 1300, type: 'repo.mapped', data: { files: FILES, total_files: FILES.length } });
    const free = [1700, 2100, 2600, 3300];
    const todo = tickets.slice(0, CHECKED[mode] ?? tickets.length);
    for (const t of todo) {
      const i = free.indexOf(Math.min(...free));
      const agent = i + 1;
      const pace = 850 + (hash(t.key) % 5) * 130;
      let at = free[i];
      const say = (/** @type {string} */ type, /** @type {any} */ data) => { out.push({ at, type, data: { agent, key: t.key, ...data } }); };
      say('ticket.assigned', {}); at += 350;
      const near = FILES.filter((f) => f[0].split('/').slice(0, 2).join('/') === t.reads[0].split('/').slice(0, 2).join('/')).map((f) => f[0]);
      say('code.searched', { query: t.search, hits: 3 + (hash(t.title) % 14), paths: [...t.reads, ...near.slice(hash(t.key) % 5, 5 + (hash(t.key) % 5))] }); at += pace;
      for (const path of t.reads) { const from = 1 + (hash(path) % 40); say('code.read', { path, from, to: from + 80 }); at += pace; }
      for (const [path, line, text] of t.struck ?? []) { say('quote.checked', { path, line, text, held: false }); at += 700; }
      for (const [path, line, text] of t.quotes) { say('quote.checked', { path, line, text, held: true }); at += 260; }
      say('ticket.verdict', { verdict: t.verdict, confidence: t.confidence, headline: t.headline, quotes: t.quotes.map(([path, line, text]) => ({ path, line, text })) });
      free[i] = at + 300;
    }
    const last = Math.max(...free);
    if (!['stalled', 'quiet'].includes(mode)) {
      const gaps = todo.length === tickets.length && tickets.length ? GAPS : [];
      for (const { after, ...g } of gaps) out.push({ at: last + 700 + after, type: 'gap.found', data: g });
      out.push({ at: last + (gaps.length ? 3200 : 400), type: 'run.finished', data: { counts: counts(todo), gaps: gaps.length, usage: { input: 9200 * todo.length + 4100, output: 610 * todo.length + 300, cost_usd: Number(((9200 * todo.length + 4100) * 0.5e-6 + (610 * todo.length + 300) * 2.5e-6).toFixed(4)) }, ms: last + 3200 } });
    } else if (mode === 'stalled') out.push({ at: last + 120_000, type: 'run.failed', data: { code: 'stalled', message: 'The check stopped answering, so it was ended' } });
  }
  return /** @type {AuditEvent[]} */ (out.map((e, i) => ({ e, i })).sort((a, b) => a.e.at - b.e.at || a.i - b.i).map(({ e }, i) => ({ seq: i + 1, at_ms: e.at, type: e.type, data: e.data })));
}
/** @param {Scripted[]} list */
const counts = (list) => list.reduce((n, t) => ({ ...n, [t.verdict]: n[t.verdict] + 1 }), { built: 0, contradicted: 0, real: 0, unclear: 0 });

// ---- The stored run --------------------------------------------------------------------------------------------------

/**
 * @typedef {{id: string, mode: string, source: 'jira' | 'github', jira_project?: string, repo: string, started: number, speed: number,
 *   sent?: {key: string, title: string, body?: string, url?: string}[]}} Stored
 */
const KEEP = 'dowser-fixture-run';
/** @type {Record<string, {as: 'close' | 'comment' | 'create', at: string, issue_key?: string}>} */
const applied = {};
const loadedAt = Date.now();
let nextIssue = 120;

/** @param {URLSearchParams} params @returns {Stored | undefined} */
function stored(params) {
  const mode = params.get('run');
  try { const kept = sessionStorage.getItem(KEEP); if (kept) return JSON.parse(kept); } catch { /* no storage */ }
  if (!mode) return undefined;
  // quiet: the last of its twelve verdicts is 50 s old when the page opens
  const ago = mode === 'running' ? 16_000 : mode === 'quiet' ? 50_000 + (play(SCRIPT, 'quiet', REPO).at(-1)?.at_ms ?? 0) : 26 * 60_000;
  return { id: `run-${mode}`, mode, source: 'jira', jira_project: 'SHOP', repo: REPO, started: loadedAt - ago, speed: 1 };
}
/** The run another person started, for &live=busy. @type {Stored} */
const OTHER = { id: 'run-other', mode: 'running', source: 'jira', jira_project: 'SHOP', repo: REPO, started: loadedAt - 9_000, speed: 1 };

/** @type {Map<string, AuditEvent[]>} */
const played = new Map();
/** @param {Stored} s */
function eventsOf(s) {
  if (s.mode === 'real') return /** @type {any} */ (real.events);
  const all = played.get(s.id) ?? (s.sent && fromExample(s.sent) ? exampleEvents(s.sent) : play(scripted(s.sent, s.mode), s.mode, s.repo));
  played.set(s.id, all);
  const now = (Date.now() - s.started) * s.speed;
  return all.filter((e) => e.at_ms <= now);
}
/** @param {Stored} s @returns {{run: Run, items: any[], gaps: any[]}} */
function snapshot(s) {
  if (s.mode === 'real') {
    return { run: /** @type {any} */ ({ ...real.run, id: s.id }), items: real.items.map((i) => ({ ...i, ...(applied[i.key] ? { applied: applied[i.key] } : {}) })), gaps: real.gaps };
  }
  const seen = eventsOf(s);
  const last = seen[seen.length - 1];
  const list = scripted(s.sent, s.mode);
  const done = new Map(seen.filter((e) => e.type === 'ticket.verdict').map((e) => [/** @type {any} */ (e.data).key, /** @type {any} */ (e.data)]));
  /** @type {any} */
  const run = { id: s.id, source: s.source, repo: s.repo, repo_url: `https://github.com/${s.repo}`, status: 'running', started_at: new Date(s.started).toISOString(), tickets: list.length };
  if (s.jira_project) run.jira_project = s.jira_project;
  if (seen.some((e) => e.type === 'repo.mapped')) run.head_sha = fromExample(s.sent) ? real.run.head_sha : SHA;
  if (last?.type === 'run.finished') Object.assign(run, { status: 'done', finished_at: new Date(s.started + last.at_ms / s.speed).toISOString(), counts: last.data.counts, usage: last.data.usage, ms: last.data.ms });
  if (last?.type === 'run.failed') Object.assign(run, { status: 'failed', finished_at: new Date(s.started + last.at_ms / s.speed).toISOString(), error: last.data, ...(done.size ? { counts: counts(list.filter((t) => done.has(t.key))) } : {}) });
  const items = list.map((t) => {
    const v = done.get(t.key);
    const url = s.sent ? s.sent.find((x) => x.key === t.key)?.url : `https://acme.atlassian.net/browse/${t.key}`;
    const struck = t.struck?.length;
    return { key: t.key, title: t.title, body: t.body, ...(url ? { url } : {}), ...(v ? { verdict: v.verdict, confidence: v.confidence, headline: v.headline, quotes: v.quotes, ...(struck ? { struck } : {}) } : {}),
      ...(applied[t.key] ? { applied: applied[t.key] } : {}) };
  });
  return { run, items, gaps: seen.filter((e) => e.type === 'gap.found').map((e) => e.data) };
}

/** A recording for the fixture build only (src/replay/index.js): the same script, never shipped. @returns {any} */
export function fixtureRecording() {
  if (new URLSearchParams(location.hash.slice(1)).get('recording') === 'real') return real;
  const s = { id: 'run-recorded', mode: 'done', source: /** @type {'jira'} */ ('jira'), jira_project: 'SHOP', repo: REPO, started: Date.parse('2026-12-21T16:20:00Z'), speed: 1 };
  const events = eventsOf(s);
  return { recorded_at: '2026-12-21T16:21:00Z', repo: REPO, ...snapshot(s), events };
}
/** @returns {boolean} */
export const recordingHidden = () => new URLSearchParams(location.hash.slice(1)).has('norecording');

// ---- The resolvers ----------------------------------------------------------------------------------------------------

const fail = (/** @type {string} */ error, /** @type {string} */ message) => ({ error, message });
/** @param {string} id @param {URLSearchParams} params @returns {Stored} */
function need(id, params) {
  const s = [stored(params), OTHER].find((x) => x?.id === id);
  if (!s) throw fail('not-found', 'That check does not exist, or it reads a project you cannot see.');
  return s;
}

/** How far the project's backlog is checked, for a finished run over Jira. @param {Stored} s @param {URLSearchParams} params */
function backlogOf(s, params) {
  const how = params.get('backlog');
  if (how === 'none' || s.source !== 'jira' || snapshot(s).run.status !== 'done') return {};
  return { backlog: how === 'all' ? { open: 23, checked: 23 } : { open: 340, checked: 23 } };
}

/** @param {string} key @param {any} p @param {URLSearchParams} params @returns {any} */
export function auditFixture(key, p, params) {
  const here = presenceFixture(key, p, params); // the issue and dashboard surfaces answer for themselves
  if (here !== undefined) return here;
  const mine = stored(params);
  switch (key) {
    case 'audit.options': {
      const why = params.get('live');
      const back = new Date(); back.setUTCMinutes(60, 0, 0);
      const live = why ? { available: false, reason: why, ...(why === 'quota' || why === 'site-limit' ? { resets_at: back.toISOString() } : {}), ...(why === 'busy' ? { running: OTHER.id } : {}) } : { available: true };
      const last = mine && snapshot(mine).run;
      if (last?.status === 'failed') delete last.counts; // as the server: a run that was given up stores no counts
      return { projects: params.has('noprojects') ? [] : [{ key: 'SHOP', name: 'Shop' }, { key: 'BILL', name: 'Billing' }, { key: 'OPS', name: 'Operations' }], live,
        demo: { repo_url: `https://github.com/${REPO}`, source: params.has('noprojects') ? 'github' : 'jira' }, ...(last ? { last_run: last } : {}), can_close: params.has('canclose'), limits: { defaultTickets: 12, maxTickets: 25 } };
    }
    case 'audit.start': {
      const repo = String(p.repo_url ?? '').replace(/^https:\/\/github\.com\//, '').split('/').slice(0, 2).join('/');
      if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw fail('bad-input', 'Give a public GitHub repository, like https://github.com/owner/name.');
      if (p.source === 'jira' && !p.jira_project) throw fail('bad-input', 'Pick a Jira project.');
      if (p.jira_project === 'OPS') throw fail('no-tickets', 'OPS has no open tickets to check');
      /** @type {Stored} */
      const s = { id: `run-${Date.now().toString(36)}`, mode: params.get('next') ?? 'done', source: p.source, ...(p.jira_project ? { jira_project: p.jira_project } : {}), repo, started: Date.now(), speed: Number(params.get('speed')) || 1, ...(p.tickets ? { sent: p.tickets } : {}) };
      try { sessionStorage.setItem(KEEP, JSON.stringify(s)); } catch { /* no storage: the run lives until a reload */ }
      return { run_id: s.id };
    }
    case 'audit.events': {
      const s = need(p.run_id, params);
      const seen = eventsOf(s);
      const events = seen.filter((e) => e.seq > (p.after ?? 0)).slice(0, 200);
      return { events, status: snapshot(s).run.status, next: events.length ? events[events.length - 1].seq : p.after ?? 0 };
    }
    case 'audit.get': { const s = need(p.run_id, params); const r = snapshot(s), n = params.get('gaps'); return { ...r, ...(n ? { gaps: r.gaps.slice(0, Number(n)) } : {}), ...backlogOf(s, params) }; }
    case 'audit.preview': {
      const { run, items } = snapshot(need(p.run_id, params));
      const t = items.find((i) => i.key === p.key);
      if (!t?.verdict || !t.quotes?.length) throw fail('bad-input', 'There is no proof to post for this ticket');
      const word = { built: 'Already done', contradicted: "Doesn't match the code", real: 'Still real', unclear: "Can't tell" }[/** @type {Verdict} */ (t.verdict)];
      return { text: [`${word}. ${claimOf(t.verdict, t.headline)}`, ...t.quotes.map((/** @type {any} */ q) => `${q.path}:${q.line}\n${q.text}`), `Checked by Dowser against ${run.repo} at ${String(run.head_sha).slice(0, 7)}. Each quoted line was found in the file.`].join('\n\n') };
    }
    case 'audit.latest': return mine && (!p.jira_project || mine.jira_project === p.jira_project) ? { ...snapshot(mine), ...backlogOf(mine, params) } : { items: [], gaps: [] };
    case 'audit.apply': {
      const s = need(p.run_id, params);
      const now = p.keys.slice(0, 3);
      const results = now.map((/** @type {string} */ k) => {
        if (k === 'SHOP-46' && p.action !== 'create') return { key: k, ok: false, message: p.action === 'close' ? 'Jira did not let you move SHOP-46: the workflow asks for a resolution first.' : 'You do not have permission to comment on SHOP-46' };
        const issue_key = p.action === 'create' ? `${p.jira_project ?? s.jira_project ?? 'SHOP'}-${nextIssue++}` : undefined;
        applied[k] = { as: p.action, at: new Date().toISOString(), ...(issue_key ? { issue_key } : {}) };
        return { key: k, ok: true, ...(issue_key ? { issue_key } : {}) };
      });
      return { results, ...(p.keys.length > now.length ? { more: true } : {}) };
    }
    case 'audit.issue': {
      const run = snapshot({ id: 'run-issue', mode: 'done', source: 'jira', jira_project: 'SHOP', repo: REPO, started: loadedAt - 3 * 3_600_000, speed: 1 });
      const item = run.items.find((i) => i.key === p.issue_key);
      return { ...(item ? { item, run: run.run } : {}), repo_url: run.run.repo_url };
    }
    case 'audit.check': return { run_id: OTHER.id };
    default: throw fail('bad-input', `Unknown resolver ${key}.`);
  }
}

// ---- api.github.com, answered here so the fixture never leaves the machine ----------------------------------------------

if (typeof window !== 'undefined' && !(/** @type {any} */ (window).__dowserGithubStub)) {
  /** @type {any} */ (window).__dowserGithubStub = true;
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    if (!url.startsWith('https://api.github.com/repos/')) return real(input, init);
    await new Promise((r) => setTimeout(r, 200));
    const how = new URLSearchParams(location.hash.slice(1)).get('github') ?? 'ok';
    const json = (/** @type {number} */ status, /** @type {any} */ body, /** @type {Record<string, string>} */ headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
    if (how === 'offline') throw new TypeError('Failed to fetch');
    if (how === 'missing') return json(404, { message: 'Not Found' });
    if (how === 'limit') return json(403, { message: 'API rate limit exceeded' }, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(Math.ceil(Date.now() / 1000) + 1500) });
    const repo = url.split('/repos/')[1].split('/issues')[0];
    const issues = how === 'empty' ? [] : SCRIPT.slice(0, 14).map((t, i) => ({ number: 412 - i * 7, title: t.title, body: t.body, html_url: `https://github.com/${repo}/issues/${412 - i * 7}` }));
    return json(200, [{ number: 415, title: 'Bump the lockfile', body: '', html_url: `https://github.com/${repo}/pull/415`, pull_request: {} }, ...issues]);
  };
}

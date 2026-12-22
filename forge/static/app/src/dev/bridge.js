// A fake `@forge/bridge` for the dev server. vite.config.js aliases `@forge/bridge` to this file only when
// VITE_DOWSER_FIXTURE=1, so the production bundle never contains it. It serves the ResolverContract keys from
// forge/src/core/types.mjs over in-memory fixture data, and mutates it on verdicts.
//
// URL hash picks the surface and test conditions:
//   #inbox (default) | #settings | #map | #panel (accepted issue SHOP-101) | #panel-none (not from Dowser)
//   &merged               #panel: one more finding merged into SHOP-101, with evidence added after the merge
//   &revised              the first verdict.accept of a card is refused: a push renamed it while the preview was open
//   &blind                the shop inbox seals Dowser's predicted verdict (Settings, Blind verdicts) until p shows it
//   &answered             the reopened DW-6 was an ask (Ask for proof) a coding agent answered: blocked, no evidence pushed
//   &ref=DW-n             deep link: the inbox focuses that card (or opens it when it is not on the page)
//   #byline (Confluence page 90211, two proposals)   &page=<id> another page (48213: one; 1: none)
//   &project=&lens=&area=  deep link: the inbox opens filtered (the map's heat cells link this way)
//   &fail=<resolver key>  that key answers {error, message}     &empty  no proposals at all
//   &failonce=<key>       that key fails for one second from its first call (React's dev StrictMode calls twice), so a
//                         later Retry succeeds; not from the page's load, which takes longer on a busy machine
//   <key>:<status>        in fail / failonce: only calls with that status (inbox.list:accepted = the Merge dialog's list)
//   &slow                 every call takes 1.5 s (to see skeletons)
//   &delay=<key>:<ms>[,<key>:<ms>]   those keys answer that much later; the others keep their time
//   #reflect              the Learning tab (`reflect.data`; github.com/acme/shop has data and trust, billing is empty)
//   The latest push of the shop inbox shows the scan-finding/1 order: three MVPs pinned, a ranked card, two in reserve;
//   DW-9 is machine pre-triaged (the toolbar's "Machine pre-triaged" filter keeps it alone).
//   &latest=<created>:<updated>   the latest push of the shop inbox carried those counts, none decided yet
//   &noevents             the shop inbox's trust has no level change
//                         Rules in force: r-opp-telemetry (overruled 3x, flagged for retirement) first, then r-sec-dev
//   &staleretire          a teammate retired the rule just before you: the first rule.decide retire is refused (stale page)
//   &fail=reflect.data | rule.decide | outcome.record | verdict.snooze | verdict.reject   that call fails
//   #settings             accept targets and Lens direction (shop has Opportunity set)   &fail=direction.set
//                         Delegated triage: shop is on (until 2099-12-31), billing off; &delegation=ended ends shop's
//                         yesterday; &fail=settings.set fails a save. DW-1 (and the #panel) was accepted by the delegate.
//   &page=<n>             inbox page size (default 4)     &mode=dark|light   colour mode (default: the OS)
//   sample.load / sample.remove   add or drop the sample inbox (`sample: true`, `source`, five sample cards); &empty
//                         hides only the acme inboxes, so `#inbox&empty` -> Load the sample -> the sample inbox
//   &sample               the sample inbox is loaded when the page opens
//   setup.status          &calls=<n> tool calls seen (default 0); &nomcp leaves mcp_url out
//   &fail=sample.load | sample.remove | setup.status   that call fails
import { setGlobalTheme } from '@atlaskit/tokens/set-global-theme';
import { linkQuery, moduleOf } from './link.js';
import { auditFixture } from './audit-fixture.js';
import {
  AREAS, CARDS, GROUP_OF, HISTORY, INBOXES, PROJECTS, PUSHES, REFLECT, SAMPLE_AREAS, SAMPLE_CARDS, SAMPLE_INBOX, SAMPLE_KEY, SAMPLE_PUSH, SAMPLE_REFLECT,
} from './fixture.js';
import { STATUSES } from '../components/labels.js';

const PAGE = 4; // small on purpose, so "Load more" and a group split across pages are exercised
const params = () => new URLSearchParams(location.hash.slice(1).replace(/^[a-z-]+&?/, ''));
const surface = () => (location.hash.slice(1).match(/^[a-z-]+/) ?? ['inbox'])[0];
let nextIssue = 102;
/** &staleretire: the teammate's retirement happens once. */
let staleRetired = false;

let cards = structuredClone(CARDS);
if (params().has('blind')) { const shop = INBOXES.find((x) => x.project_key === 'github.com/acme/shop'); if (shop) shop.blind_verdicts = true; }
// &answered: DW-6 was snoozed as an ask, and a coding agent answered it blocked with no evidence of its own
if (params().has('answered')) {
  const c6 = cards.find((c) => c.ref === 'DW-6');
  if (c6) {
    c6.ask = 'Check whether the decoder overflow is reachable from product image uploads.';
    c6.delta = { since: 'decision', new_evidence: 0,
      decision: { ...c6.delta.decision, ask: c6.ask },
      answer: { status: 'blocked', note: 'The sharp build here has no overflow probe; it needs the production image set.', at: '2026-10-20T08:00:00.000Z' } };
  }
}
/** A finding a person merged into SHOP-101, whose evidence grew by one item after the merge (`#panel&merged`). */
const MERGED_INTO_101 = (() => {
  const base = structuredClone(CARDS.find((c) => c.ref === 'DW-2') ?? CARDS[1]);
  return {
    ...base, ref: 'DW-40', fp: '4040404040404040', status: 'merged', merged_into: 'SHOP-101', title: 'Show the shipping cost on the cart page',
    decided_at: '2026-10-20T09:00:00.000Z',
    evidence: [...(base.evidence ?? []).slice(0, 1), { type: 'ticket', ref: 'SHOP-120', url: 'https://acme.atlassian.net/browse/SHOP-120', quote: 'Why is shipping only shown at payment?', new: true }],
  };
})();

/** As the server's reflect.mjs predictionOf: the sample cards decided here, scored against their predicted verdict. */
function samplePrediction() {
  const RANK = { accept: 2, defer: 1, reject: 0, accepted: 2, snoozed: 1, rejected: 0 };
  const scored = cards.filter((c) => c.sample && c.predicted_verdict && ['accepted', 'rejected', 'snoozed'].includes(c.status));
  if (!scored.length) return {};
  const count = (list) => {
    const n = list.length;
    const agreed = list.filter((c) => RANK[c.predicted_verdict] === RANK[c.status]).length;
    const over = list.filter((c) => RANK[c.predicted_verdict] > RANK[c.status]).length;
    return { n, agreed, overrated: over, underrated: n - agreed - over, ...(n >= 5 ? { rate: Math.round((agreed / n) * 100) / 100 } : {}) };
  };
  const lenses = [...new Set(scored.map((c) => c.lens))].map((lens) => ({ lens, ...count(scored.filter((c) => c.lens === lens)) }));
  const misses = scored.filter((c) => RANK[c.predicted_verdict] !== RANK[c.status]).reverse().slice(0, 5).map((c) => ({
    ref: c.ref, title: c.title, lens: c.lens, predicted: c.predicted_verdict, ...(c.predicted_why ? { predicted_why: c.predicted_why } : {}), status: c.status,
    ...(c.reason ? { reason: c.reason } : {}), ...(c.note ? { note: c.note } : {}), decided_at: c.decided_at ?? new Date().toISOString(),
  }));
  return { prediction: { ...count(scored), lenses, misses } };
}

// The sample inbox: absent until sample.load (or &sample), as on a fresh site. &empty hides the acme inboxes only.
const sampleInbox = structuredClone(SAMPLE_INBOX);
let sampleLoaded = false;
let sampleStepped = false;
PUSHES.push(SAMPLE_PUSH);
for (const c of SAMPLE_CARDS) GROUP_OF[c.ref] = SAMPLE_PUSH.run_id;
function loadSample() {
  if (sampleLoaded) return false;
  sampleLoaded = true;
  cards.push(...structuredClone(SAMPLE_CARDS));
  return true;
}
if (params().has('sample')) loadSample();
const empty = () => params().has('empty');
/** The inboxes this person sees, in inbox.list order. */
const allInboxes = () => [...(empty() ? [] : INBOXES), ...(sampleLoaded ? [sampleInbox] : [])];
const known = (key) => allInboxes().some((i) => i.project_key === key);
/** The cards of the inboxes listed: &empty hides the acme cards, the sample's stay. */
const liveCards = () => cards.filter((c) => !empty() || c.sample);
const history = structuredClone(HISTORY);
const reflect = structuredClone(REFLECT);
// Lens direction per inbox (direction.get / direction.set); the first inbox has one lens set.
/** @type {Record<string, Record<string, {focus?: string[], exclude?: string[], spaces?: string[], notes?: string}>>} */
const directions = {
  [INBOXES[0].project_key]: {
    opportunity: { focus: ['checkout', 'CSV and PDF exports'], exclude: ['admin console'], notes: 'This quarter is about retention: fewer drop-offs after the first order.' },
  },
};
const LENS_IDS = ['opportunity', 'ux-friction', 'doc-drift', 'security-cra'];
const NO_VERDICTS = { accepted: 0, rejected: 0, snoozed: 0, merged: 0 };
const EMPTY_REFLECT = { totals: { open: 0, accepted: 0, rejected: 0, snoozed: 0, merged: 0 }, rejects: [], notes: [], pushes: [], lens_yield: [], rules: [], candidates: [], outcomes: [],
  verdicts_by: { human: NO_VERDICTS, delegate: NO_VERDICTS } };
// &delegation=ended: the shop inbox's delegated triage ended yesterday (Settings shows the ended state)
if (params().get('delegation') === 'ended') INBOXES[0].delegate_until = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);

/** An inbox summary as inbox.list / settings.* return it: the open count and the count per status. */
function summary(i) {
  const by_status = Object.fromEntries(STATUSES.map((s) => [s, cards.filter((c) => c.project_key === i.project_key && c.status === s).length]));
  return { ...i, open: by_status.open, by_status };
}
function err(error, message) { return { error, message }; }
/** The pushed areas of an inbox (`map.data`, the area filter). */
const areasFor = (key) => (key === SAMPLE_KEY ? SAMPLE_AREAS : AREAS[key] ?? []);
/** The areas a card counts in: the longest area prefix of each anchor path and code/doc evidence path. */
function areasOf(c, paths) {
  const touched = [...(c.anchors ?? []).map((a) => String(a).split('#')[0]),
    ...(c.evidence ?? []).filter((e) => e.type === 'code' || e.type === 'doc').map((e) => String(e.ref).replace(/#.*$/, '').replace(/:\d+(?:[-:]\d+)?$/, ''))];
  const out = new Set();
  for (const p of touched) {
    let best;
    for (const a of paths) if ((p === a || p.startsWith(`${a}/`)) && (!best || a.length > best.length)) best = a;
    if (best) out.add(best);
  }
  return out;
}
/**
 * The order inside a push group, as forge/src/core/cards.mjs ORDER: MVPs first, ranked before reserve, the stored
 * score desc with unscored cards after every scored one, then confidence desc (the fixture's array order breaks ties).
 */
const CONF = { high: 0, medium: 1, low: 2 };
function policy(a, b) {
  const key = (c) => [c.mvp ? 0 : 1, c.band === 'reserve' ? 1 : 0, typeof c.score === 'number' ? 0 : 1, -(c.score ?? 0), CONF[c.confidence] ?? 2];
  const ka = key(a);
  const kb = key(b);
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
  return 0;
}
function decide(ref, status, extra = {}) {
  const c = cards.find((x) => x.ref === ref);
  if (!c) throw err('bad-input', `No proposal ${ref}.`);
  if (c.status !== 'open') throw err('bad-input', `${ref} is already ${c.status}.`);
  Object.assign(c, { status }, extra);
  delete c.reopened;
  delete c.change;
  (history[ref] ??= []).push({ fp: c.fp, status, decided_by: 'forge:dev-user', decided_by_name: 'Dev User', decided_at: new Date().toISOString(), external_ref: ref, ...extra });
  return c;
}

const handlers = {
  'inbox.list'({ project_key, status, lens, area, cursor, pretriaged }) {
    if (pretriaged !== undefined && typeof pretriaged !== 'boolean') throw err('bad-input', 'pretriaged must be true or false');
    if (area !== undefined && !project_key) throw err('bad-input', 'area needs project_key: areas belong to one inbox');
    const paths = area !== undefined ? (areasFor(project_key)).map((a) => a.path) : [];
    // As the server: "All inboxes" leaves the sample out unless it is the only inbox.
    const live = liveCards();
    const hideSample = !project_key && live.some((c) => !c.sample);
    // Any status here: as on the server, the cursor's row keeps its place in the order after a decision moved it.
    const pick = live.filter((c) => !(hideSample && c.sample) && (!project_key || c.project_key === project_key) && (!lens || c.lens === lens)
      && (!pretriaged || c.pretriaged_by) && (area === undefined || (paths.includes(area) && areasOf(c, paths).has(area))));
    const every = [...PUSHES].sort((a, b) => b.at.localeCompare(a.at))
      .flatMap((p) => pick.filter((c) => GROUP_OF[c.ref] === p.run_id).sort(policy).map((c) => [p, c]));
    const start = cursor === undefined ? 0 : every.findIndex(([, c]) => `k${c.ref}` === cursor) + 1;
    if (cursor !== undefined && start === 0) throw err('bad-cursor', 'The cursor is not valid.');
    const ordered = every.slice(start).filter(([, c]) => !status || c.status === status);
    const size = Number(params().get('page')) || PAGE;
    const page = ordered.slice(0, size);
    const groups = [];
    for (const [p, c] of page) {
      let g = groups[groups.length - 1];
      if (!g || g.run_id !== p.run_id) {
        g = { run_id: p.run_id, at: p.at, items: [] };
        if (p.head_sha) g.head_sha = p.head_sha;
        groups.push(g);
      }
      g.items.push(c);
    }
    const out = {
      inboxes: allInboxes().map(summary),
      groups,
    };
    if (size < ordered.length) out.next = `k${page[page.length - 1][1].ref}`;
    return out;
  },
  // "Possibly already in Jira" (forge/src/core/sources.mjs relatedIssues): DW-14 has two look-alikes in SHOP; every
  // card lists its own ticket evidence as `cited`
  'jira.related'({ ref }) {
    const c = cards.find((x) => x.ref === ref);
    if (!c) throw err('bad-input', `No proposal ${ref}.`);
    const cited = (c.evidence ?? []).filter((e) => e.type === 'ticket' && /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/.test(e.ref))
      .map((e) => ({ key: e.ref, ...(e.url ? { url: e.url } : {}) }));
    const issues = ref === 'DW-14' ? [
      { key: 'SHOP-77', title: 'Retry declined card payments automatically', url: 'https://acme.atlassian.net/browse/SHOP-77', shared: ['declined', 'card', 'payment'] },
      { key: 'SHOP-64', title: 'Explain why a card payment was declined', url: 'https://acme.atlassian.net/browse/SHOP-64', shared: ['card', 'declined'] },
    ] : [];
    return { issues, cited };
  },
  'proposal.get'({ ref }) {
    const card = cards.find((c) => c.ref === ref);
    if (!card) throw err('bad-input', `No proposal ${ref}.`);
    return { card, history: history[ref] ?? [] };
  },
  'verdict.accept'({ ref, jira_project_key, issue_type_id, note }) {
    const c = cards.find((x) => x.ref === ref);
    const inbox = allInboxes().find((i) => i.project_key === c?.project_key);
    const project = jira_project_key ?? inbox?.jira_project_key;
    if (!project || !(issue_type_id ?? inbox?.issue_type_id)) throw err('bad-input', 'This inbox has no Jira target. Set one in Settings.');
    if (project === 'BILL') throw err('unavailable', 'Jira refused to create the issue: the Billing project is archived.');
    // &revised: a push renamed the card while its preview was open; the first accept is refused as the server does
    if (params().has('revised') && c && !c.revisedOnce) {
      c.revisedOnce = true;
      c.title = `${c.title} (revised by the latest push)`;
      c.revision = 'fixture-revision-2';
      throw err('bad-input', `${ref} changed since you opened the preview: the title is now "${c.title}". Nothing was created in Jira; check the new preview and confirm again`);
    }
    const key = `${project}-${nextIssue++}`;
    return { card: decide(ref, 'accepted', { issue_ref: key, issue_url: `https://acme.atlassian.net/browse/${key}`, ...(note ? { note } : {}) }) };
  },
  'verdict.reject'({ refs, reason, note }) {
    if (reason === 'other' && !note) throw err('bad-input', 'A note is required when the reason is other.');
    return { cards: refs.map((r) => decide(r, 'rejected', note ? { reason, note } : { reason })) };
  },
  'verdict.snooze'({ refs, note, until, ask }) {
    if (ask === true && (!note || refs.length !== 1)) throw err('bad-input', 'an ask needs its question as the note, for one ref');
    return { cards: refs.map((r) => decide(r, 'snoozed', { ...(note ? { note } : {}), ...(until ? { snooze_until: until } : {}), ...(ask === true ? { ask: note } : {}) })) };
  },
  'verdict.merge'({ ref, into, target }) {
    if (into === 'NOPE-1') throw err('bad-input', 'NOPE-1 does not exist or you cannot see it.');
    // a look-alike from jira.related is merged into with an explicit Jira target, never inferred
    if (/^SHOP-(77|64)$/.test(into) && target !== 'jira') throw err('bad-input', `${into} was sent without target: jira.`);
    return { card: decide(ref, 'merged', { merged_into: into }) };
  },
  'settings.get'() {
    return { inboxes: allInboxes().map(summary) };
  },
  'settings.set'(p) {
    const { project_key, jira_project_key, issue_type_id } = p;
    const i = allInboxes().find((x) => x.project_key === project_key);
    if (!i) throw err('unknown-project', `No inbox ${project_key}.`);
    const target = jira_project_key !== undefined || issue_type_id !== undefined;
    const delegate = ['delegate_until', 'delegate_accepts_per_day', 'delegate_rejects_per_day'].some((k) => p[k] !== undefined);
    // blind verdicts (forge core/app.mjs setSettings): the inbox seals Dowser's prediction until shown
    if (p.blind_verdicts !== undefined) {
      if (typeof p.blind_verdicts !== 'boolean') throw err('bad-input', 'blind_verdicts must be true or false');
      if (p.blind_verdicts) i.blind_verdicts = true; else delete i.blind_verdicts;
      if (!target && !delegate) return { inbox: summary(i) };
    }
    if (!target && !delegate) throw err('bad-input', 'settings.set takes jira_project_key and issue_type_id, the delegate_* fields, or both');
    // the delegation, as forge/src/core/delegate.mjs delegationInput checks it
    if (delegate) {
      if (i.sample) throw err('bad-input', `${SAMPLE_KEY} takes no delegated triage`);
      if (p.delegate_until === '') {
        delete i.delegate_until; delete i.delegate_accepts_per_day; delete i.delegate_rejects_per_day;
      } else {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.delegate_until))) throw err('bad-input', `delegate_until is a calendar date YYYY-MM-DD (got ${JSON.stringify(p.delegate_until)})`);
        const earliest = new Date(Date.now() - 12 * 3_600_000).toISOString().slice(0, 10);
        if (p.delegate_until < earliest) throw err('bad-input', `delegate_until must be today or later (${earliest}); got ${p.delegate_until}`);
        for (const k of ['delegate_accepts_per_day', 'delegate_rejects_per_day']) {
          if (!Number.isInteger(p[k]) || p[k] < 0 || p[k] > 200) throw err('bad-input', `${k} is a whole number from 0 to 200`);
        }
        Object.assign(i, { delegate_until: p.delegate_until, delegate_accepts_per_day: p.delegate_accepts_per_day, delegate_rejects_per_day: p.delegate_rejects_per_day });
      }
    }
    if (target) Object.assign(i, { jira_project_key, issue_type_id });
    return { inbox: summary(i) };
  },
  'jira.projects'() { return { projects: PROJECTS }; },
  'direction.get'({ project_key }) {
    if (!known(project_key)) throw err('unknown-project', `No inbox ${project_key}.`);
    return { lenses: directions[project_key] ?? {} };
  },
  'direction.set'({ project_key, lens, focus, exclude, notes, spaces }) {
    if (!known(project_key)) throw err('unknown-project', `No inbox ${project_key}.`);
    if (!LENS_IDS.includes(lens)) throw err('bad-input', `lens must be one of ${LENS_IDS.join(', ')}.`);
    const list = (v) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean) : []);
    /** @type {{focus?: string[], exclude?: string[], spaces?: string[], notes?: string}} */
    const d = {};
    for (const [k, v] of /** @type {['focus' | 'exclude' | 'spaces', string[]][]} */ ([['focus', list(focus)], ['exclude', list(exclude)], ['spaces', list(spaces)]])) {
      if (v.length > 10) throw err('bad-input', `${k} holds ${v.length} items; at most 10.`);
      if (v.some((x) => x.length > 120)) throw err('bad-input', `Each ${k} item is at most 120 characters.`);
      if (v.length) d[k] = v;
    }
    if (d.spaces && lens !== 'doc-drift') throw err('bad-input', 'spaces go only with the doc-drift lens.');
    if (d.spaces?.some((s) => !/^[A-Za-z0-9_~-]+$/.test(s))) throw err('bad-input', 'A space key is letters, digits, _ ~ or -.');
    if (typeof notes === 'string' && notes.trim()) d.notes = notes.trim();
    const all = (directions[project_key] ??= {});
    if (Object.keys(d).length === 0) { delete all[lens]; return { lens }; }
    all[lens] = d;
    return { lens, direction: d };
  },
  'panel.forIssue'({ issue_key }) {
    const card = cards.find((c) => c.issue_ref === issue_key);
    // findings merged into the issue (in this session, or one seeded by &merged): evidence after the merge is New
    const merged = cards.filter((c) => c.status === 'merged' && c.merged_into === issue_key);
    if (params().has('merged') && issue_key === 'SHOP-101') merged.push(MERGED_INTO_101);
    const out = card ? { card, history: history[card.ref] ?? [] } : { history: [] };
    return merged.length ? { ...out, merged } : out;
  },
  'map.data'({ project_key }) {
    if (!project_key) throw err('bad-input', 'project_key is required.');
    if (!known(project_key)) throw err('unknown-project', `No inbox ${project_key}.`);
    if (empty() && project_key !== SAMPLE_KEY) return { areas: [], points: [] };
    const points = cards.filter((c) => c.project_key === project_key && c.status === 'open' && c.effort?.size)
      .map((c) => {
        const p = { ref: c.ref, lens: c.lens, effort: c.effort.size, confidence: c.confidence };
        if (c.delivery_risk?.blast) p.blast = c.delivery_risk.blast;
        return p;
      });
    // The counts come from the cards, by the same mapping the area filter uses (as forge/src/core/areas.mjs), so a
    // cell's number is what its inbox link lists.
    const list = areasFor(project_key);
    const paths = list.map((a) => a.path);
    const areas = list.map((a) => {
      const by = {};
      for (const c of cards) {
        if (c.project_key !== project_key || (c.status !== 'open' && c.status !== 'accepted') || !areasOf(c, paths).has(a.path)) continue;
        const n = (by[c.lens] ??= { lens: c.lens, open: 0, accepted: 0 });
        n[c.status] += 1;
      }
      return { ...a, proposals: Object.values(by).sort((x, y) => x.lens.localeCompare(y.lens)) };
    });
    return { areas, points };
  },
  'reflect.data'({ project_key }) {
    if (!project_key) throw err('bad-input', 'project_key is required.');
    if (!known(project_key)) throw err('unknown-project', `No inbox ${project_key}.`);
    if (project_key === SAMPLE_KEY) return { ...SAMPLE_REFLECT, ...samplePrediction() };
    if (empty()) return EMPTY_REFLECT;
    let out = reflect[project_key] ?? EMPTY_REFLECT;
    const latest = params().get('latest');
    if (latest && out.pushes[0]) {
      const [created, updated] = latest.split(':').map(Number);
      const { dup_rate: _, ...push } = out.pushes[0];
      out = { ...out, pushes: [{ ...push, created, updated, open: created, accepted: 0, rejected: 0, snoozed: 0, ...(created + updated > 0 ? { dup_rate: updated / (created + updated) } : {}) }, ...out.pushes.slice(1)] };
    }
    if (params().has('noevents') && out.trust) out = { ...out, trust: { ...out.trust, events: [] } };
    return out;
  },
  // The sample inbox (forge/src/core/sample.mjs on the server): load is idempotent, remove keeps the Jira issues.
  'sample.load'() {
    // As the server: the load runs in budgeted steps, so the first call answers `more` and the next one finishes.
    if (!sampleLoaded && !sampleStepped) { sampleStepped = true; return { project_key: SAMPLE_KEY, created: 0, more: true }; }
    const created = loadSample();
    return created ? { project_key: SAMPLE_KEY, created: SAMPLE_CARDS.length } : { project_key: SAMPLE_KEY, created: 0, already: true };
  },
  // the sample's second act (forge core/sample.mjs nextSample): the bundled later scan lands once, then `already`
  'sample.next'() {
    if (!sampleLoaded) throw err('bad-input', 'load the sample first: there is no sample inbox to run the next scan on');
    const next = sampleInbox.source.next;
    if (!next) return { project_key: SAMPLE_KEY, created: 0, already: true };
    delete /** @type {any} */ (sampleInbox.source).next;
    const run = '2026-11-25T14-52-18Z-s2';
    PUSHES.push({ run_id: run, at: new Date().toISOString(), head_sha: next.head_sha, project_key: SAMPLE_KEY });
    const fresh = structuredClone(SAMPLE_CARDS[0]);
    Object.assign(fresh, { ref: 'DW-36', fp: '1f2e3d4c5b6a7980', title: 'Say on the first-run screen what the sample is a scan of', change: 'new', last_push_at: new Date().toISOString() });
    cards.push(fresh);
    GROUP_OF[fresh.ref] = run;
    sampleInbox.source = { ...sampleInbox.source, head_sha: next.head_sha, scanned_at: next.scanned_at };
    return { project_key: SAMPLE_KEY, run_id: run, head_sha: next.head_sha, scanned_at: next.scanned_at, created: 1, updated: 2, reopened: 0, held: 1, rechecked: SAMPLE_CARDS.length };
  },
  'sample.remove'() {
    if (!sampleLoaded) return { removed: true, issues_kept: 0 };
    const kept = cards.filter((c) => c.sample && c.issue_ref).length;
    cards = cards.filter((c) => !c.sample);
    for (const c of SAMPLE_CARDS) delete history[c.ref];
    delete sampleInbox.jira_project_key; delete sampleInbox.issue_type_id;
    sampleInbox.source = structuredClone(SAMPLE_INBOX.source); // a reload offers the next scan again
    sampleLoaded = false;
    return { removed: true, issues_kept: kept };
  },
  'setup.status'() {
    const calls = Number(params().get('calls')) || 0;
    /** @type {{mcp_url?: string, tools: {calls: number, last_at?: string, last_tool?: string}, sample: {loaded: boolean}}} */
    const out = { tools: { calls }, sample: { loaded: sampleLoaded } };
    if (!params().has('nomcp')) out.mcp_url = 'https://dev-app.atlassian-dev.net/x1/mcp/dowser';
    if (calls > 0) Object.assign(out.tools, { last_at: new Date(Date.now() - 42 * 60000).toISOString(), last_tool: 'dowser_proposals_push' });
    return out;
  },
  'rule.decide'({ project_key, id, state, text }) {
    const rule = reflect[project_key]?.rules.find((r) => r.id === id);
    if (!rule) throw err('bad-input', `No rule ${id}.`);
    if (state !== 'accepted' && state !== 'declined' && state !== 'retired') throw err('bad-input', 'state must be accepted, declined or retired.');
    // as the server's compare-and-set: offered -> accepted|declined, accepted -> retired
    const from = state === 'retired' ? 'accepted' : 'offered';
    if (state === 'retired' && params().has('staleretire') && !staleRetired) {
      staleRetired = true;
      Object.assign(rule, { state: 'retired', decided_by_name: 'Priya Natarajan', decided_at: new Date().toISOString() });
      delete rule.overrules; delete rule.retire;
    }
    if (rule.state !== from) throw err('bad-input', `rule ${id} is ${rule.state}, not ${from}; reload it`);
    Object.assign(rule, { state, decided_by_name: 'Dev User', decided_at: new Date().toISOString() }, text ? { text } : {});
    if (state === 'retired') { delete rule.overrules; delete rule.retire; }
    return { rule: { ...rule } };
  },
  'outcome.record'({ ref, rating, note }) {
    if (!['right', 'partly', 'wrong'].includes(rating)) throw err('bad-input', 'rating must be right, partly or wrong.');
    const data = Object.values(reflect).find((d) => d.candidates.some((c) => c.ref === ref));
    if (!data) throw err('bad-input', `${ref} is not an accepted item waiting for an outcome.`);
    const cand = /** @type {typeof data.candidates[number]} */ (data.candidates.find((c) => c.ref === ref));
    data.candidates = data.candidates.filter((c) => c.ref !== ref);
    const outcome = { ref, fp: '0000', rating, issue_ref: cand.issue_ref, decided_by: 'forge:dev-user', decided_by_name: 'Dev User', recorded_at: new Date().toISOString(), title: cand.title, ...(note ? { note } : {}) };
    data.outcomes.unshift(outcome);
    return { outcome, candidates: data.candidates };
  },
  'byline.forPage'({ page_id }) {
    if (!/^[0-9]+$/.test(String(page_id ?? ''))) throw err('bad-input', 'page_id must be a Confluence page id.');
    // As the server does: a `page` evidence ref or a doc_impact entry that is the page id (forge-mcp-2: a page ref is its id).
    const hit = cards.filter((c) => (c.status === 'open' || c.status === 'accepted')
      && ((c.doc_impact ?? []).includes(page_id) || c.evidence.some((e) => e.type === 'page' && e.ref === page_id)));
    // page 90211 was edited after its accepted card's decision (core/doc-drift.mjs page_edits)
    if (page_id === '90211') {
      const at = '2026-11-06T09:00:00.000Z';
      return { count: hit.length, cards: hit.map((c) => (c.status === 'accepted' ? { ...c, page_edited_since_decision: true } : c)), page_edited_at: at };
    }
    return { count: hit.length, cards: hit };
  },
  'byline.draftFix'({ page_id, ref }) {
    if (params().get('nocomment')) throw err('unavailable', 'Confluence did not take the comment (403); you may need permission to comment on this page');
    return { comment: { page_id, id: '9001', ref } };
  },
};

/** `&fail=` fails every matching call, `&failonce=` those within a second of the first; `key:status` matches one status. */
/** @type {number | undefined} */
let failingSince;
function fails(key, payload) {
  const match = (spec) => spec === key || (payload?.status && spec === `${key}:${payload.status}`);
  if (match(params().get('fail'))) return true;
  const once = params().get('failonce');
  if (!once || !match(once)) return false;
  failingSince ??= Date.now();
  return Date.now() - failingSince < 1000;
}

/** The extra time `&delay=` gives a key, in ms. */
function delayOf(key) {
  for (const spec of (params().get('delay') ?? '').split(',')) {
    const [k, ms] = spec.split(':');
    if (k === key) return Number(ms) || 0;
  }
  return 0;
}

export async function invoke(key, payload = {}) {
  await new Promise((r) => setTimeout(r, (params().has('slow') ? 1500 : 150) + delayOf(key)));
  if (fails(key, payload)) return err('unavailable', `The ${key} resolver is unavailable (fixture).`);
  const h = key.startsWith('audit.') ? (/** @type {any} */ p) => auditFixture(key, p, params()) : handlers[key];
  if (!h) return err('bad-input', `Unknown resolver ${key}.`);
  // the decisions this page sent, for specs that check a payload key the UI does not echo (blind verdicts)
  if (key.startsWith('verdict.')) (/** @type {any} */ (globalThis).__dowserVerdicts ??= []).push({ key, payload: structuredClone(payload) });
  try {
    return structuredClone(h(payload));
  } catch (e) {
    if (e && typeof e === 'object' && 'error' in e) return e;
    throw e;
  }
}

/** The context of the check's surfaces outside the global page. @param {string} s @param {any} base @param {string} issue */
function issueSurface(s, base, issue) {
  const moduleKey = moduleOf(s);
  if (s === 'gadget') return { ...base, localId: `${base.localId}${moduleKey}`, moduleKey, extension: { type: 'jira:dashboardGadget', entryPoint: 'view', gadget: { id: '10001' } } };
  if (s === 'issue-check' || s === 'check-action') {
    return { ...base, localId: `${base.localId}${moduleKey}`, moduleKey,
      extension: { type: s === 'issue-check' ? 'jira:issueContext' : 'jira:issueAction', issue: { key: issue, id: '10000' }, project: { key: issue.split('-')[0] } } };
  }
  return undefined;
}

export const view = {
  async getContext() {
    const s = surface();
    if (s === 'panel' || s === 'panel-none') {
      return { moduleKey: 'dowser-evidence', extension: { type: 'jira:issuePanel', issue: { key: s === 'panel' ? 'SHOP-101' : 'SHOP-1', id: '10000' } } };
    }
    const base = { siteUrl: 'https://acme.atlassian.net', environmentId: 'dev-env', localId: 'ari:cloud:ecosystem::extension/dev-app/dev-env/static/' };
    if (s === 'banner') {
      return {
        ...base, localId: `${base.localId}dowser-doc-banner`, moduleKey: 'dowser-doc-banner',
        extension: { type: 'confluence:pageBanner', content: { id: params().get('page') ?? '90211', type: 'page' }, space: { key: 'OPS' } },
      };
    }
    if (s === 'byline') {
      return {
        ...base, localId: `${base.localId}dowser-doc-impact`, moduleKey: 'dowser-doc-impact',
        extension: { type: 'confluence:contentBylineItem', content: { id: params().get('page') ?? '90211', type: 'page' }, space: { key: 'OPS' } },
      };
    }
    const shown = issueSurface(s, base, params().get('issue') ?? 'SHOP-101');
    if (shown) return shown;
    return { ...base, localId: `${base.localId}dowser-inbox`, moduleKey: 'dowser-inbox', extension: { type: 'jira:globalPage', location: `https://acme.atlassian.net/jira/apps/dev/dowser/${s}${linkQuery(params())}` } };
  },
  close: async () => { console.info('[fixture] view.close'); },
  theme: { enable: async () => { await setGlobalTheme({ colorMode: /** @type {any} */ (params().get('mode') ?? 'auto') }); } },
};

export const router = {
  navigate: async (to) => {
    // The Jira surfaces navigate with a target object; its path is the route.
    if (typeof to === 'object') { location.hash = String(/** @type {any} */ (to).path ?? 'inbox').replace(/^\//, ''); return; }
    // In-app navigation: the last path segment is the route, which the fixture carries in the hash.
    const u = new URL(to);
    const route = u.pathname.split('/').filter(Boolean).pop() ?? 'inbox';
    location.hash = `${route}${linkQuery(u.searchParams).replace(/^\?/, '&')}`;
  },
  open: async (to) => { console.info('[fixture] router.open', to); },
  reload: async () => location.reload(),
};

// Reload the surface when the hash changes, so one dev tab can visit all of them.
window.addEventListener('hashchange', () => location.reload());

export { requestJira } from './presence-fixture.js';

/** Rovo in the fixture: `&rovo` turns it on, so the "Ask Dowser" buttons show. */
export const rovo = {
  isEnabled: async () => params().has('rovo'),
  open: async (/** @type {any} */ p) => { console.info('[fixture] rovo.open', p?.prompt); },
};
export const events = { on: async () => ({ unsubscribe() {} }) };

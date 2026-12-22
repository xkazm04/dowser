// @ts-check
// `dowser_memory_pull` (additive to forge-mcp-2): the inbox as the team's memory of record. A skill store is per
// machine, so a teammate, a reinstall or a CI runner starts with no decisions and would re-propose everything the
// team already rejected. This tool pages the inbox's DECIDED items (accepted, rejected, snoozed, merged) with the
// record each was pushed with and its decision, oldest item first, plus the rules decided in Forge on the first
// page; the skill's `hydrate` stores them as decided cards. Read-only. Open items stay out: they are the inbox's
// work, not memory.
import { evidenceOfMany, needInbox, roleOf, toProposal } from './store.mjs';
import { AppError, needStr, omitAbsent } from './util.mjs';

/** @typedef {import('./ports.mjs').Deps} Deps */

/** Decided items per page (a record with its evidence and body runs to a few KB). */
export const MEMORY_PAGE = 50;
const DECIDED = ['accepted', 'rejected', 'snoozed', 'merged'];

/**
 * @param {Deps} deps
 * @param {Record<string, unknown>} args  {project_key, after?, fps?}: `after` is "0" for the first page, then the cursor;
 *   `fps` (C2, additive) is a comma-separated list of at most MEMORY_PAGE fingerprints: exactly those decided items (a
 *   returning runner pulls the cards of verdicts it never held), with `after` optional and no rules
 * @returns {Promise<{items: Record<string, unknown>[], cursor: string, more?: true, rules?: Record<string, unknown>[]}>}
 */
export async function memoryPull(deps, args) {
  const { db } = deps;
  const projectKey = needStr(args, 'project_key');
  if (args.fps !== undefined && args.fps !== null && args.fps !== '') return byFps(deps, projectKey, args.fps, args.after);
  const raw = args.after;
  if (typeof raw !== 'string' || !/^(0|[1-9][0-9]{0,15})$/.test(raw)) {
    throw new AppError('bad-cursor', `after ${JSON.stringify(raw)} was not issued by this server; send "0" for the first page`);
  }
  await needInbox(db, projectKey);
  const after = Number(raw);
  const rows = await db.query(
    `SELECT * FROM proposals WHERE project_key = ? AND status IN (${DECIDED.map(() => '?').join(', ')}) AND id > ? ORDER BY id LIMIT ${MEMORY_PAGE + 1}`,
    [projectKey, ...DECIDED, after],
  );
  const page = rows.slice(0, MEMORY_PAGE);
  const items = await itemsOf(db, page);
  const cursor = page.length ? String(page[page.length - 1].id) : raw;
  /** @type {{items: Record<string, unknown>[], cursor: string, more?: true, rules?: Record<string, unknown>[]}} */
  const out = { items, cursor };
  if (rows.length > MEMORY_PAGE) out.more = true;
  if (after === 0) {
    out.rules = (await db.query("SELECT * FROM rules WHERE project_key = ? AND state IN ('accepted', 'declined', 'retired') ORDER BY decided_at, id", [projectKey]))
      .map((r) => omitAbsent({ id: r.id, lens: r.lens, kind: r.kind ?? 'exclude', state: r.state, text: r.text, until: r.until_date,
        match: typeof r.match_json === 'string' && r.match_json ? JSON.parse(r.match_json) : undefined, offered_at: r.offered_at,
        decided_by: r.decided_by, decided_at: r.decided_at }));
  }
  return out;
}

/**
 * Decided rows as memory items: the record each was pushed (or filed) with, its evidence, and its decision.
 * @param {import('./ports.mjs').Db} db
 * @param {import('./ports.mjs').Row[]} rows
 * @returns {Promise<Record<string, unknown>[]>}
 */
async function itemsOf(db, rows) {
  const props = rows.map(toProposal);
  // the record is stored without its evidence (its own table): one batched read puts it back, as {type, ref, quote?, url?}
  const ev = await evidenceOfMany(db, props);
  return props.map((p) => {
    const { status: _pushed, evidence_roles: roles, ...rec } = /** @type {Record<string, any>} */ (p.record ?? {});
    const evidence = (ev.get(p.id) ?? []).map((e) => omitAbsent({ type: e.type, ref: e.ref, quote: e.quote, url: e.url, role: roleOf(roles, e) }));
    return omitAbsent({
      ...rec, evidence, fp: p.fp, external_ref: p.ref, status: p.status, reason: p.reason, note: p.note, merged_into: p.merged_into,
      decided_by: p.decided_by, decided_at: p.decided_at, issue_ref: p.issue_ref, issue_url: p.issue_url,
      snooze_until: p.status === 'snoozed' ? p.snooze_until : undefined,
    });
  });
}

/**
 * `dowser_memory_pull` with `fps` (C2): exactly the named cards that are decided in the inbox (an open or unknown fp
 * is left out), in id order. The cursor echoes `after` (or "0"); no rules ride along.
 * @param {Deps} deps
 * @param {string} projectKey
 * @param {unknown} raw
 * @param {unknown} after
 */
async function byFps(deps, projectKey, raw, after) {
  const fps = typeof raw === 'string' ? [...new Set(raw.split(',').map((s) => s.trim()).filter(Boolean))] : [];
  if (!fps.length || fps.length > MEMORY_PAGE || !fps.every((f) => /^[0-9a-f]{16}$/.test(f))) {
    throw new AppError('bad-input', `fps is a comma-separated list of 1-${MEMORY_PAGE} 16-hex fingerprints`);
  }
  if (after !== undefined && !(typeof after === 'string' && /^(0|[1-9][0-9]{0,15})$/.test(after))) {
    throw new AppError('bad-cursor', `after ${JSON.stringify(after)} was not issued by this server; send "0" for the first page`);
  }
  await needInbox(deps.db, projectKey);
  const rows = await deps.db.query(
    `SELECT * FROM proposals WHERE project_key = ? AND status IN (${DECIDED.map(() => '?').join(', ')}) AND fp IN (${fps.map(() => '?').join(', ')}) ORDER BY id`,
    [projectKey, ...DECIDED, ...fps],
  );
  return { items: await itemsOf(deps.db, rows), cursor: typeof after === 'string' ? after : '0' };
}

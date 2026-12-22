// @ts-check
// The one dispatch door (mcp-tools: "Schemas are contracts; enforcement is the server's"): every MCP tool,
// resolver and Rovo action passes through here, which checks the caller, validates, runs the core and turns a
// failure into `{error, message}`. Forge-free: index.js supplies the Deps and the caller's accountId.
import { cardOf, getProposal, bylineForPage, inboxSummaries, listInbox, panelForIssue } from './cards.mjs';
import { mapData, pushAreas } from './areas.mjs';
import { pushProposals } from './push.mjs';
import { observed, recordCall } from './observe.mjs';
import { loadSample, nextSample, removeSample, setupStatus } from './sample.mjs';
import { outcomeRecord, reflectData, reflectSync, ruleDecide } from './reflect.mjs';
import { memoryPull } from './memory.mjs';
import { workGet, workList, workReport } from './work.mjs';
import { draftFix } from './doc-drift.mjs';
import { relatedIssues, sourcesGoals, sourcesPages, sourcesTickets } from './sources.mjs';
import { directionGet, directionSet, directionTool } from './direction.mjs';
import { getInbox, isSampleKey } from './store.mjs';
import { accept, deciderOf, merge, mergeTarget, pullVerdicts, record, reject, snooze } from './verdicts.mjs';
import { DELEGATE, VERBS, delegationInput, recordVerdicts } from './delegate.mjs';
import { accessFor } from './access.mjs';
import { AUDIT, ticketCheck } from './audit/index.mjs';
import { AppError, FP_RE, ISSUE_KEY_RE, errTag, isObj, isSchemaBehind, needStr, omitAbsent, optStr } from './util.mjs';

export { isSchemaBehind };
import { INBOX_STATUSES, REF_RE, SAMPLE_KEY, SAMPLE_RESERVED } from './types.mjs';
import { LENSES, isOneOf } from '../shared/model.mjs';

/**
 * @typedef {import('./ports.mjs').Deps} Deps
 * @typedef {import('./types.mjs').ToolError} ToolError
 * @typedef {import('./types.mjs').ResolverContract} ResolverContract
 * @typedef {import('./types.mjs').Via} Via
 * @typedef {import('./access.mjs').Access} Access
 * @typedef {(deps: Deps, args: Record<string, any>, accountId: string, acc: Access) => Promise<object>} Handler
 */

/** The thirteen forge-mcp-2 tools (reflect_sync, direction_get, memory_pull, the three work tools and verdicts_record are
 * additive to the original six). */
export const TOOL_NAMES = /** @type {const} */ (['dowser_sources_tickets', 'dowser_sources_pages', 'dowser_sources_goals',
  'dowser_proposals_push', 'dowser_verdicts_pull', 'dowser_areas_push', 'dowser_reflect_sync', 'dowser_direction_get', 'dowser_memory_pull',
  'dowser_work_list', 'dowser_work_get', 'dowser_work_report', 'dowser_verdicts_record']);
/** The Rovo agent actions (dowser_sources_goals is shared with the MCP tools). */
export const ROVO_ACTIONS = /** @type {const} */ (['dowser_inbox_list', 'dowser_proposal_explain', 'dowser_verdict_record', 'dowser_ticket_check']);

// ------------------------------------------------------------------------------------------------ access
// Every handler below opens its inbox through `acc` (core/access.mjs) before it reads or writes: by project key,
// by item ref, or as the list of inboxes the caller may see. The scan-source tools read Jira and Confluence as
// the caller and touch no inbox.

/** @param {Access} acc @param {Record<string, any>} a */
const openProject = (acc, a) => acc.inbox(needStr(a, 'project_key'));

/** @param {Deps} d @param {Access} acc @param {Record<string, any>} a */
async function openIfExists(d, acc, a) {
  // The key as the handler will read it (needStr trims): looked up untrimmed, a spaced key finds no inbox and skips the check.
  if (typeof a.project_key === 'string' && a.project_key.trim() && (await getInbox(d.db, needStr(a, 'project_key')))) await openProject(acc, a);
}

/**
 * Every ref of a bulk decision must be openable; a non-string is left to the handler's own validation. Answers the
 * refs with each openable one as its DW ref, so the handler finds the very item the check opened (an fp that another,
 * closed inbox also holds is never looked up again across every inbox).
 * @param {Access} acc @param {unknown} refs
 * @returns {Promise<unknown>}
 */
async function openRefs(acc, refs) {
  if (!Array.isArray(refs)) return refs;
  const strs = refs.filter((r) => typeof r === 'string');
  const items = strs.length ? await acc.proposals(strs) : [];
  let i = 0;
  return refs.map((r) => (typeof r === 'string' ? items[i++].ref : r));
}

/**
 * Opens the item `a[key]` names and answers `a` with it as its DW ref (see openRefs).
 * @param {Access} acc @param {Record<string, any>} a @param {string} [key]
 */
async function openRef(acc, a, key = 'ref') {
  const p = await acc.proposal(needStr(a, key));
  return { p, args: { ...a, [key]: p.ref } };
}

/**
 * Jira writes run as the app (accept creates the issue, merge comments on one), so the caller's own Jira
 * permission is checked first: a person may only make the app do what they could do themselves.
 * @param {Access} acc
 * @param {string} perm  CREATE_ISSUES | ADD_COMMENTS
 * @param {{projectKey?: string, issueKey?: string}} on
 */
async function needJira(acc, perm, on) {
  if (await acc.may(perm, on)) return;
  // Jira answers the same for an issue that is not there (atlassian.mjs: 404), and a typed key may simply be a typo.
  if (perm !== 'CREATE_ISSUES') throw new AppError('forbidden', `You do not have permission to comment on ${on.issueKey}, or that issue does not exist. Check the key; Dowser will not do this for you without the permission`);
  throw new AppError('forbidden', `You do not have permission to create issues in Jira project ${on.projectKey}, so Dowser will not do it for you`);
}

/**
 * Accept: the item must be openable and the caller must be allowed to create an issue in the target project
 * (the one passed with the accept, else the inbox setting; with neither, `accept` explains what is missing).
 * @param {Deps} d @param {Access} acc @param {string} ref @param {string | undefined} jiraProjectKey
 */
async function openAccept(d, acc, ref, jiraProjectKey) {
  const p = await acc.proposal(ref);
  const target = jiraProjectKey ?? (await getInbox(d.db, p.project_key))?.jira_project_key;
  if (target) await needJira(acc, 'CREATE_ISSUES', { projectKey: target });
  return p.ref;
}

/**
 * Merge: the item must be openable; the target is either another item (which must be openable too; `merge`
 * keeps it in the same inbox) or a Jira issue the caller may comment on. `target` (`jira` | `item`, optional) says
 * which, as `merge` reads it (verdicts.mjs mergeTarget).
 * @param {Access} acc @param {unknown} ref @param {unknown} into @param {unknown} [target]
 */
async function openMerge(acc, ref, into, target = undefined) {
  if (typeof ref !== 'string') return { ref, into, target };
  const p = await acc.proposal(ref);
  if (typeof into !== 'string') return { ref: p.ref, into, target };
  const kind = mergeTarget(into.trim(), target);
  if (kind === 'jira') await needJira(acc, 'ADD_COMMENTS', { issueKey: into.trim() });
  else if (REF_RE.test(into) || FP_RE.test(into)) return { ref: p.ref, into: (await acc.proposal(into)).ref, target };
  return { ref: p.ref, into, target };
}

/**
 * One verdict by status through the shared decision path (core/verdicts.mjs record), after the same checks a person's
 * decision gets: the item must be openable, an accept needs Create issues in the target project, a merge into a Jira
 * issue needs Add comments there. The Rovo `dowser_verdict_record` action and a delegate's `dowser_verdicts_record`
 * both decide through here; only the decider differs.
 * @param {Deps} d @param {Access} acc
 * @param {{ref: unknown, status: unknown, reason?: unknown, note?: unknown, merged_into?: unknown, until?: unknown}} a
 * @param {import('./verdicts.mjs').Decider} by
 */
async function recordOne(d, acc, a, by) {
  let { ref, merged_into: into } = a;
  if (a.status === 'merged') ({ ref, into } = await openMerge(acc, a.ref, a.merged_into));
  else if (a.status === 'accepted' && typeof a.ref === 'string') ref = await openAccept(d, acc, a.ref, undefined);
  else [ref] = /** @type {unknown[]} */ (await openRefs(acc, [a.ref]));
  return record(d, { ref, status: a.status, reason: a.reason, note: a.note, merged_into: into, until: a.until }, by);
}

/**
 * `dowser_verdicts_record`: a delegate's verdicts in one inbox (core/delegate.mjs). The caller must be able to open the
 * inbox, and each item must be one of its items; then each verdict goes through recordOne as DELEGATE.
 * @type {Handler}
 */
async function verdictsRecord(d, a, _, acc) {
  const inbox = await openProject(acc, a);
  return recordVerdicts(d, inbox, a.verdicts_json, async (v) => {
    const p = await acc.proposal(v.ref);
    if (p.project_key !== inbox.project_key) throw new AppError('bad-input', `${p.ref} is in another inbox, not ${inbox.project_key}`);
    const { card } = await recordOne(d, acc, { ref: p.ref, status: VERBS[v.verdict], reason: v.reason, note: v.note, merged_into: v.into, until: v.until }, DELEGATE);
    return { issue_ref: card.issue_ref };
  });
}

/** @type {Record<typeof TOOL_NAMES[number], Handler>} */
const TOOLS = {
  dowser_sources_tickets: (d, a) => sourcesTickets(d, a),
  dowser_sources_pages: (d, a) => sourcesPages(d, a),
  dowser_sources_goals: (d) => sourcesGoals(d),
  // A first push (of proposals or areas) creates the inbox, stamped with the caller as its creator; a push to an
  // inbox that exists needs access to it.
  dowser_proposals_push: async (d, a, id, acc) => { await openIfExists(d, acc, a); return pushProposals(d, a, id); },
  dowser_verdicts_pull: async (d, a, _, acc) => { await openProject(acc, a); return pullVerdicts(d, a); },
  dowser_areas_push: async (d, a, id, acc) => { await openIfExists(d, acc, a); return pushAreas(d, a, id); },
  dowser_reflect_sync: async (d, a, _, acc) => { await openProject(acc, a); return reflectSync(d, a); },
  dowser_direction_get: async (d, a, _, acc) => { await openProject(acc, a); return directionTool(d, a); },
  dowser_memory_pull: async (d, a, _, acc) => { await openProject(acc, a); return memoryPull(d, a); },
  // the work queue (core/work.mjs): the inbox's access rule, and a report comments only where the caller may
  dowser_work_list: async (d, a, _, acc) => { await openProject(acc, a); return workList(d, a); },
  dowser_work_get: async (d, a, _, acc) => workGet(d, (await openRef(acc, a)).args),
  dowser_work_report: async (d, a, id, acc) => {
    const { p, args } = await openRef(acc, a);
    if (p.issue_ref) await needJira(acc, 'ADD_COMMENTS', { issueKey: p.issue_ref });
    return workReport(d, args, deciderOf(id));
  },
  // delegated triage: the inbox's delegation and caps gate the shared decision path; never sets the delegation
  dowser_verdicts_record: verdictsRecord,
};

/**
 * The decider of an inbox resolver call. `blind` (optional, a boolean the inbox sends): whether the person decided with
 * Dowser's prediction sealed; anything else is `bad-input`.
 * @param {string} accountId @param {Via} via @param {unknown} [blind]
 */
const who = (accountId, via, blind = undefined) => {
  if (blind !== undefined && typeof blind !== 'boolean') throw new AppError('bad-input', 'blind must be true or false');
  return blind === undefined ? { by: deciderOf(accountId), via } : { by: deciderOf(accountId), via, blind };
};

/**
 * A missing user grant for an as-user call: @forge/api `NeedsAuthenticationError`, whose `name` is
 * `NEEDS_AUTHENTICATION_ERR` (out/api/errors.js), matched by name so the core stays Forge-free. It escapes
 * `answer` so a Custom UI resolver can let Forge show its consent screen.
 * @param {unknown} e
 */
export const isConsent = (e) => /** @type {any} */ (e)?.name === 'NEEDS_AUTHENTICATION_ERR';

/**
 * Runs `fn` and maps a failure to `{error, message}`: an AppError keeps its code; anything else is logged by its
 * name and code only (an error's message can carry Jira response text or SQL detail) and answered as
 * `unavailable` (no internals leak to the caller).
 * @param {() => Promise<object>} fn
 * @returns {Promise<object>}
 */
export async function answer(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e instanceof AppError) return { error: e.code, message: e.message };
    if (isSchemaBehind(e) || isConsent(e)) throw e; // the entry point migrates and retries / asks for consent
    const err = /** @type {any} */ (e);
    console.error(`dowser: unexpected failure (${String(err?.name ?? typeof e)}${err?.code ? ` ${String(err.code)}` : ''})`);
    return { error: 'unavailable', message: 'Dowser hit an unexpected error; try again, and report it if it repeats' };
  }
}

/** @param {unknown} accountId @returns {string} */
function needAccount(accountId) {
  if (typeof accountId !== 'string' || !accountId.trim()) {
    throw new AppError('unauthorized', 'no signed-in Atlassian account on this call; sign in again');
  }
  return accountId;
}

/** @param {unknown} payload @returns {Record<string, any>} */
const argsOf = (payload) => (isObj(payload) ? payload : {});

/**
 * The tools that write to (or read on behalf of a scan from) one inbox: each refuses the sample inbox's reserved
 * key with `bad-input` before any access check, so a scan never lands in the sample (core/sample.mjs).
 */
const SAMPLE_REFUSED = new Set(['dowser_proposals_push', 'dowser_areas_push', 'dowser_reflect_sync', 'dowser_direction_get', 'dowser_verdicts_record']);

/**
 * A forge-mcp-2 tool call.
 * @param {Deps} deps
 * @param {string | undefined} name
 * @param {unknown} payload
 * @param {unknown} accountId
 * @returns {Promise<object>} the tool's JSON, or `{error, message}`
 */
export function runTool(deps, name, payload, accountId) {
  return toolCall(deps, name, payload, accountId, 'mcp');
}

/**
 * A tool call from `surface` (an MCP client, or the Rovo agent running a shared tool). A call to a known tool is
 * counted in `tool_calls` (observe.mjs recordCall) once it has answered, whatever it answered.
 * @param {Deps} deps
 * @param {string | undefined} name
 * @param {unknown} payload
 * @param {unknown} accountId
 * @param {'mcp' | 'rovo'} surface
 * @returns {Promise<object>}
 */
function toolCall(deps, name, payload, accountId, surface) {
  return observed(deps, 'tool', name, payload, async () => {
    const out = await answer(async () => {
      const id = needAccount(accountId);
      if (!name || !Object.hasOwn(TOOLS, name)) throw new AppError('bad-input', `unknown tool ${JSON.stringify(name)}`);
      const args = argsOf(payload);
      if (SAMPLE_REFUSED.has(name) && isSampleKey(args.project_key)) throw new AppError('bad-input', SAMPLE_RESERVED);
      return TOOLS[/** @type {typeof TOOL_NAMES[number]} */ (name)](deps, args, id, accessFor(deps, id));
    });
    if (name && Object.hasOwn(TOOLS, name)) await recordCall(deps, surface, name);
    return out;
  });
}

/**
 * The resolver handlers (Custom UI). `via` is `panel` for the issue panel module, else `inbox`.
 * @type {{[K in keyof ResolverContract]: (deps: Deps, p: Record<string, any>, accountId: string, via: Via, acc: Access) => Promise<object>}}
 */
export const RESOLVERS = {
  'inbox.list': async (d, p, _, __, acc) => {
    const project = optStr(p, 'project_key');
    if (project) await acc.inbox(project);
    if (p.pretriaged !== undefined && typeof p.pretriaged !== 'boolean') throw new AppError('bad-input', 'pretriaged must be true or false');
    const area = optStr(p, 'area');
    if (p.area !== undefined && !area) throw new AppError('bad-input', 'area must be a non-empty area path');
    if (area && !project) throw new AppError('bad-input', 'area needs project_key: areas belong to one inbox');
    return listInbox(d.db, { project_key: project, status: optStr(p, 'status'), lens: optStr(p, 'lens'), area, cursor: optStr(p, 'cursor'), pretriaged: p.pretriaged === true || undefined, visible: await acc.visibleKeys() });
  },
  'proposal.get': async (d, p, _, __, acc) => getProposal(d, (await acc.proposal(needStr(p, 'ref'))).ref),
  'verdict.accept': async (d, p, id, via, acc) => {
    const ref = await openAccept(d, acc, needStr(p, 'ref'), optStr(p, 'jira_project_key'));
    return accept(d, { ref, jira_project_key: optStr(p, 'jira_project_key'), issue_type_id: optStr(p, 'issue_type_id'), note: p.note, revision: p.revision }, who(id, via, p.blind));
  },
  'verdict.reject': async (d, p, id, via, acc) => reject(d, { refs: await openRefs(acc, p.refs), reason: p.reason, note: p.note }, who(id, via, p.blind)),
  'verdict.snooze': async (d, p, id, via, acc) => snooze(d, { refs: await openRefs(acc, p.refs), note: p.note, until: p.until, ask: p.ask }, who(id, via, p.blind)),
  'verdict.merge': async (d, p, id, via, acc) => merge(d, await openMerge(acc, p.ref, p.into, p.target), who(id, via, p.blind)),
  // "Possibly already in Jira" (core/sources.mjs): read-only; the search runs as the caller, in the inbox's Jira project
  'jira.related': async (d, p, _, __, acc) => {
    const item = await acc.proposal(needStr(p, 'ref'));
    const card = await cardOf(d.db, item);
    return relatedIssues(d, { title: item.title, topic: item.record.topic, evidence: card.evidence }, (await getInbox(d.db, item.project_key))?.jira_project_key);
  },
  'settings.get': async (d, _, __, ___, acc) => ({ inboxes: await inboxSummaries(d.db, await acc.visibleKeys()) }),
  'settings.set': (d, p, _, __, acc) => setSettings(d, p, acc),
  'jira.projects': async (d) => {
    if (!d.jira) throw new AppError('unavailable', 'Jira is not reachable from this module');
    try { return { projects: await d.jira.listProjects() }; } catch (e) {
      if (isConsent(e)) throw e;
      throw new AppError('unavailable', `Jira did not list projects (${errTag(e)})`);
    }
  },
  // The panel shows an item, and each finding merged into the issue, only to someone who may open its inbox (filtered
  // before anything is read into the answer); anyone who may open none of them sees the empty panel.
  'panel.forIssue': async (d, p, _, __, acc) => {
    const key = needStr(p, 'issue_key');
    if (!ISSUE_KEY_RE.test(key)) throw new AppError('bad-input', `${key} is not a Jira issue key`);
    return panelForIssue(d, key, (keys) => acc.visibleAmong(keys));
  },
  'map.data': async (d, p, _, __, acc) => { await openProject(acc, p); return mapData(d.db, needStr(p, 'project_key')); },
  // Permissions are asked only for the inboxes the page's items sit in. The sample stays out of a byline unless it is
  // the only inbox the caller can see (store.mjs itemScope), and only that case needs every inbox.
  'byline.forPage': async (d, p, _, __, acc) => bylineForPage(d.db, needStr(p, 'page_id'), async (keys) => {
    const vis = await acc.visibleAmong(keys);
    return vis.length > 0 && vis.every((k) => isSampleKey(k)) ? acc.visibleKeys() : vis;
  }),
  // a footer comment as the person (core/doc-drift.mjs): the item must be one they may open; Confluence decides the rest
  'byline.draftFix': async (d, p, _, __, acc) => draftFix(d, (await openRef(acc, p)).args),
  'reflect.data': async (d, p, _, __, acc) => { await openProject(acc, p); return reflectData(d, p); },
  'rule.decide': async (d, p, id, _, acc) => { await openProject(acc, p); return ruleDecide(d, p, id); },
  'outcome.record': async (d, p, id, _, acc) => outcomeRecord(d, (await openRef(acc, p)).args, id),
  'direction.get': async (d, p, _, __, acc) => { await openProject(acc, p); return directionGet(d, p); },
  'direction.set': async (d, p, id, _, acc) => { await openProject(acc, p); return directionSet(d, p, id); },
  // The first-run screen. Load and remove check their own access (core/sample.mjs): load opens an existing sample
  // like any inbox; remove is for the person who loaded it or a Jira admin.
  'sample.load': (d, _, id) => loadSample(d, id),
  'sample.remove': (d, _, id) => removeSample(d, id),
  // the sample's second act: replay the next bundled later scan onto the judge's decisions (core/sample.mjs)
  'sample.next': (d, _, id) => nextSample(d, id),
  'setup.status': (d) => setupStatus(d),
  // The backlog check (core/audit): each entry checks its own access through `acc`.
  'audit.options': (d, p, id, _, acc) => AUDIT['audit.options'](d, p, id, acc),
  'audit.start': (d, p, id, _, acc) => AUDIT['audit.start'](d, p, id, acc),
  'audit.events': (d, p, id, _, acc) => AUDIT['audit.events'](d, p, id, acc),
  'audit.get': (d, p, id, _, acc) => AUDIT['audit.get'](d, p, id, acc),
  'audit.latest': (d, p, id, _, acc) => AUDIT['audit.latest'](d, p, id, acc),
  'audit.preview': (d, p, id, _, acc) => AUDIT['audit.preview'](d, p, id, acc),
  'audit.apply': (d, p, id, _, acc) => AUDIT['audit.apply'](d, p, id, acc),
  'audit.issue': (d, p, id, _, acc) => AUDIT['audit.issue'](d, p, id, acc),
  'audit.check': (d, p, id, _, acc) => AUDIT['audit.check'](d, p, id, acc),
};

/** The `settings.set` keys of the delegation (core/delegate.mjs). */
const DELEGATE_KEYS = ['delegate_until', 'delegate_accepts_per_day', 'delegate_rejects_per_day'];

/**
 * `settings.set`: the accept target of one inbox, its delegated triage, or both. Setting the target also decides who
 * may open the inbox from now on (core/access.mjs), so the caller must be able to open the inbox now AND to browse
 * and create issues in the new project: nobody can move an inbox into a project they could not use themselves.
 * The delegation (`delegate_until` with both caps, or `delegate_until: ''` to switch it off) needs only the inbox,
 * and never the sample's. This resolver is its only writer: only the inbox global page may call it (MODULE_KEYS),
 * and no MCP tool or Rovo action sets it.
 * @param {Deps} d
 * @param {Record<string, any>} p
 * @param {Access} acc
 * @returns {Promise<{inbox: import('./types.mjs').InboxSummary}>}
 */
async function setSettings(d, p, acc) {
  const projectKey = needStr(p, 'project_key');
  const withTarget = p.jira_project_key !== undefined || p.issue_type_id !== undefined;
  const withDelegate = DELEGATE_KEYS.some((k) => p[k] !== undefined);
  const withBlind = p.blind_verdicts !== undefined;
  if (withBlind && typeof p.blind_verdicts !== 'boolean') throw new AppError('bad-input', 'blind_verdicts must be true or false');
  if (!withTarget && !withDelegate && !withBlind) throw new AppError('bad-input', 'settings.set takes jira_project_key and issue_type_id, the delegate_* fields, or both; blind_verdicts may go alone or with either');
  const delegation = withDelegate ? delegationInput(p, d.now()) : undefined;
  if (delegation && isSampleKey(projectKey)) throw new AppError('bad-input', `${SAMPLE_KEY} takes no delegated triage`);
  /** @type {[string, string] | undefined} */
  let target;
  if (withTarget) {
    const jiraKey = needStr(p, 'jira_project_key');
    const typeId = needStr(p, 'issue_type_id');
    if (!/^[A-Z][A-Z0-9_]{0,63}$/.test(jiraKey)) throw new AppError('bad-input', `${jiraKey} is not a Jira project key`);
    if (!/^[0-9]{1,32}$/.test(typeId)) throw new AppError('bad-input', 'issue_type_id must be a Jira issue type id');
    target = [jiraKey, typeId];
  }
  await acc.inbox(projectKey);
  if (target) {
    const [jiraKey, typeId] = target;
    if (!(await acc.may('BROWSE_PROJECTS', { projectKey: jiraKey }))) throw new AppError('forbidden', `You cannot browse Jira project ${jiraKey}, so it cannot be this inbox's project`);
    await needJira(acc, 'CREATE_ISSUES', { projectKey: jiraKey });
    await d.db.exec('UPDATE inboxes SET jira_project_key = ?, issue_type_id = ? WHERE project_key = ?', [jiraKey, typeId, projectKey]);
  }
  if (delegation) {
    await d.db.exec('UPDATE inboxes SET delegate_until = ?, delegate_accepts_per_day = ?, delegate_rejects_per_day = ? WHERE project_key = ?', [...delegation, projectKey]);
  }
  // blind verdicts (L2): the inbox seals Dowser's predicted verdict until the person shows it; off = NULL
  if (withBlind) await d.db.exec('UPDATE inboxes SET blind_verdicts = ? WHERE project_key = ?', [p.blind_verdicts ? 1 : null, projectKey]);
  const inbox = (await inboxSummaries(d.db, [projectKey]))[0];
  return { inbox: /** @type {import('./types.mjs').InboxSummary} */ (inbox) };
}

/**
 * The resolver keys each Custom UI module may call: the ones its own screen uses (static/app/src/routes). The
 * issue panel and the Confluence byline are read-only views of one issue or page; the inbox global page holds
 * every other screen. An unknown module may call nothing.
 * @type {Record<string, readonly string[]>}
 */
export const MODULE_KEYS = Object.freeze({
  'dowser-evidence': ['panel.forIssue'],
  'dowser-doc-impact': ['byline.forPage', 'byline.draftFix'],
  'dowser-doc-banner': ['byline.forPage'],
  'dowser-issue-check': ['audit.issue', 'audit.check', 'audit.events'],
  'dowser-check-action': ['audit.issue', 'audit.check', 'audit.events'],
  'dowser-gadget': ['audit.latest', 'audit.events'],
  'dowser-inbox': Object.keys(RESOLVERS).filter((k) => k !== 'panel.forIssue' && k !== 'byline.forPage' && k !== 'byline.draftFix'),
});

/** @param {string | undefined} moduleKey @param {string} key */
export const resolverAllowed = (moduleKey, key) => Boolean(moduleKey && Object.hasOwn(MODULE_KEYS, moduleKey) && MODULE_KEYS[moduleKey].includes(key));

/**
 * A resolver call. The caller is `context.accountId`; never an argument.
 * @param {Deps} deps
 * @param {string} key
 * @param {unknown} payload
 * @param {unknown} accountId
 * @param {Via} via
 * @returns {Promise<object>}
 */
export function runResolver(deps, key, payload, accountId, via) {
  return observed(deps, 'resolver', key, payload, () => answer(async () => {
    const id = needAccount(accountId);
    if (!Object.hasOwn(RESOLVERS, key)) throw new AppError('bad-input', `unknown resolver ${key}`);
    return RESOLVERS[/** @type {keyof ResolverContract} */ (key)](deps, argsOf(payload), id, via, accessFor(deps, id));
  }));
}

// ------------------------------------------------------------------------------------------------- rovo

/**
 * One compact line of a card for the agent: no body, no evidence. `new_evidence` = the card's `delta` count, when it has one.
 * @param {import('./types.mjs').Card} c
 */
const brief = (c) => omitAbsent({
  ref: c.ref, fp: c.fp, project_key: c.project_key, status: c.status, lens: c.lens, title: c.title, rationale: c.rationale,
  confidence: c.confidence, effort: c.effort?.size, score: c.score, band: c.band, mvp: c.mvp, evidence_count: c.evidence.length,
  evidence_types: [...new Set(c.evidence.map((e) => e.type))].sort(), reopened: c.reopened,
  new_evidence: c.delta?.new_evidence, issue_ref: c.issue_ref, sample: c.sample,
});

/**
 * `dowser_inbox_list`: compact items in inbox policy order (newest push first).
 * @param {Deps} d
 * @param {Record<string, any>} a
 * @param {string} _
 * @param {Access} acc
 */
async function rovoList(d, a, _, acc) {
  const status = optStr(a, 'status') ?? 'open';
  const lens = optStr(a, 'lens');
  if (!isOneOf(INBOX_STATUSES, status)) throw new AppError('bad-input', `status must be one of ${INBOX_STATUSES.join(', ')}`);
  if (lens !== undefined && !isOneOf(LENSES, lens)) throw new AppError('bad-input', `lens must be one of ${LENSES.join(', ')}`);
  const limit = a.limit === undefined ? 20 : a.limit;
  if (!Number.isInteger(limit) || limit < 1) throw new AppError('bad-input', 'limit must be an integer >= 1');
  const project = optStr(a, 'project_key');
  if (project) await acc.inbox(project);
  const page = await listInbox(d.db, { project_key: project, status, lens, visible: await acc.visibleKeys() });
  const items = page.groups.flatMap((g) => g.items).slice(0, Math.min(limit, 50)).map(brief);
  return { items, inboxes: page.inboxes.map((i) => ({ project_key: i.project_key, open: i.open })) };
}

/**
 * `dowser_proposal_explain`: the full card (body, evidence with links, effort basis, risk) and its history.
 * @param {Deps} d
 * @param {Record<string, any>} a
 * @param {string} _
 * @param {Access} acc
 */
async function rovoExplain(d, a, _, acc) {
  return getProposal(d, (await acc.proposal(needStr(a, 'ref'))).ref);
}

/** @type {Record<typeof ROVO_ACTIONS[number], Handler>} */
const ROVO = {
  dowser_inbox_list: rovoList,
  dowser_proposal_explain: rovoExplain,
  dowser_verdict_record: async (d, a, id, acc) => {
    const { card } = await recordOne(d, acc, { ref: a.ref, status: a.status, reason: a.reason, note: a.note, merged_into: a.merged_into }, who(id, 'rovo'));
    return { recorded: card.status, card: brief(card) };
  },
  dowser_ticket_check: (d, a, id, acc) => ticketCheck(d, a, id, acc),
};

/**
 * A Rovo agent action. `dowser_sources_goals` is also an agent action and runs as the tool.
 * @param {Deps} deps
 * @param {string | undefined} name
 * @param {unknown} payload
 * @param {unknown} accountId  the person chatting with the agent
 * @returns {Promise<object>}
 */
export function runRovo(deps, name, payload, accountId) {
  if (name && /** @type {readonly string[]} */ (TOOL_NAMES).includes(name)) return toolCall(deps, name, payload, accountId, 'rovo');
  // No Rovo action writes by project_key (dowser_verdict_record takes a ref; deciding a sample card is the
  // point of the sample), so the reserved-key refusal is the shared tools' (toolCall).
  return observed(deps, 'rovo', name, payload, async () => {
    const out = await answer(async () => {
      const id = needAccount(accountId);
      if (!name || !Object.hasOwn(ROVO, name)) throw new AppError('bad-input', `unknown action ${JSON.stringify(name)}`);
      return ROVO[/** @type {typeof ROVO_ACTIONS[number]} */ (name)](deps, argsOf(payload), id, accessFor(deps, id));
    });
    if (name && Object.hasOwn(ROVO, name)) await recordCall(deps, 'rovo', name);
    return out;
  });
}


/** @param {unknown} v @param {string} k */
const has = (v, k) => isObj(v) && v[k] !== undefined && v[k] !== null;

/**
 * Which tool or action a call is for. The action key comes from the invocation (`getAppContext().moduleKey`,
 * else a `moduleKey` the platform put on the context or payload). When none of those is a known name (the
 * rovo:mcp docs do not say which key a tool call carries), it is inferred from the argument shape, which is
 * unambiguous across the tools: verdicts_json -> record, proposals_json -> push, areas_json -> areas, rules_json -> reflect,
 * lens -> direction, query+limit -> tickets, query -> pages, project_key -> pull, nothing -> goals. A reflect
 * call without rules_json, or a direction call without lens, looks like a pull by shape alone, so callers send
 * `rules_json: "[]"` and `lens: "all"` (the skill does). Rovo: ref+status -> record, ref -> explain, else list.
 * @param {'mcp' | 'rovo'} surface
 * @param {(string | undefined)[]} candidates  moduleKey values in order of trust
 * @param {unknown} payload
 * @returns {string}
 */
export function actionName(surface, candidates, payload) {
  /** @type {readonly string[]} */
  const known = surface === 'mcp' ? TOOL_NAMES : [...ROVO_ACTIONS, 'dowser_sources_goals'];
  for (const c of candidates) if (c && known.includes(c)) return c;
  if (surface === 'mcp') {
    if (has(payload, 'verdicts_json')) return 'dowser_verdicts_record';
    if (has(payload, 'proposals_json')) return 'dowser_proposals_push';
    if (has(payload, 'areas_json')) return 'dowser_areas_push';
    if (has(payload, 'rules_json')) return 'dowser_reflect_sync';
    if (has(payload, 'lens')) return 'dowser_direction_get';
    if (has(payload, 'after')) return 'dowser_memory_pull';
    if (has(payload, 'queue')) return 'dowser_work_list';
    if (has(payload, 'ref')) return has(payload, 'status') ? 'dowser_work_report' : 'dowser_work_get';
    if (has(payload, 'query')) return has(payload, 'limit') ? 'dowser_sources_tickets' : 'dowser_sources_pages';
    if (has(payload, 'project_key')) return 'dowser_verdicts_pull';
    return 'dowser_sources_goals';
  }
  if (has(payload, 'issue_key')) return 'dowser_ticket_check';
  if (has(payload, 'ref')) return has(payload, 'status') ? 'dowser_verdict_record' : 'dowser_proposal_explain';
  return 'dowser_inbox_list';
}

// A `@forge/bridge` stand-in for local-server mode (`npm run dev:local`, i.e. vite --mode local-forge). Every invoke is
// POSTed as `{key, payload}` to `http://127.0.0.1:${VITE_DOWSER_LOCAL_PORT || 4710}/invoke`, and the JSON body
// (the resolver result, or `{error, message}`) is returned as the resolver's answer. The server is not part of
// this bundle. vite.config.js aliases `@forge/bridge` to this file only in that mode, so a Forge build never has it.
//
// URL hash picks the surface, as in the fixture bridge: #inbox (default) | #map | #reflect | #settings |
// #panel&issue=SHOP-101 | #byline&page=<id> | #banner&page=<id>; &ref=DW-n, &project=, &lens= and &area= deep-link
// the inbox (dev/link.js, shared with the fixture bridge). Every invoke names the surface's module, so the local
// server answers a key the module may not call as Forge does.
import { setGlobalTheme } from '@atlaskit/tokens/set-global-theme';
import { linkQuery, moduleOf } from './link.js';

const PORT = import.meta.env.VITE_DOWSER_LOCAL_PORT || '4710';
const ENDPOINT = `http://127.0.0.1:${PORT}/invoke`;
const params = () => new URLSearchParams(location.hash.slice(1).replace(/^[a-z-]+&?/, ''));
const surface = () => (location.hash.slice(1).match(/^[a-z-]+/) ?? ['inbox'])[0];

export async function invoke(key, payload = {}) {
  let res;
  try {
    res = await fetch(ENDPOINT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key, payload, module: moduleOf(surface()) }) });
  } catch {
    return { error: 'unavailable', message: `The local Dowser server at ${ENDPOINT} did not answer. Is it running?` };
  }
  try {
    return await res.json();
  } catch {
    return { error: 'unavailable', message: `The local Dowser server answered ${res.status} without JSON.` };
  }
}

export const view = {
  async getContext() {
    const s = surface();
    if (s === 'panel') {
      return { moduleKey: 'dowser-evidence', extension: { type: 'jira:issuePanel', issue: { key: params().get('issue') ?? 'SHOP-101', id: '10000' } } };
    }
    const base = { siteUrl: 'http://127.0.0.1', environmentId: 'local-env', localId: 'ari:cloud:ecosystem::extension/local-app/local-env/static/' };
    if (s === 'banner') {
      return {
        ...base, localId: `${base.localId}dowser-doc-banner`, moduleKey: 'dowser-doc-banner',
        extension: { type: 'confluence:pageBanner', content: { id: params().get('page') ?? '1', type: 'page' }, space: { key: 'LOCAL' } },
      };
    }
    if (s === 'byline') {
      return {
        ...base, localId: `${base.localId}dowser-doc-impact`, moduleKey: 'dowser-doc-impact',
        extension: { type: 'confluence:contentBylineItem', content: { id: params().get('page') ?? '1', type: 'page' }, space: { key: 'LOCAL' } },
      };
    }
    if (s === 'gadget' || s === 'issue-check' || s === 'check-action') {
      const issue = params().get('issue') ?? 'DOW-1';
      return { ...base, localId: `${base.localId}${moduleOf(s)}`, moduleKey: moduleOf(s), extension: s === 'gadget'
        ? { type: 'jira:dashboardGadget', entryPoint: 'view', gadget: { id: '10001' } }
        : { type: s === 'issue-check' ? 'jira:issueContext' : 'jira:issueAction', issue: { key: issue, id: '10000' }, project: { key: issue.split('-')[0] } } };
    }
    return { ...base, localId: `${base.localId}dowser-inbox`, moduleKey: 'dowser-inbox', extension: { type: 'jira:globalPage', location: `http://127.0.0.1/jira/apps/local/dowser/${s}${linkQuery(params())}` } };
  },
  close: async () => { console.info('[local] view.close'); },
  theme: { enable: async () => { await setGlobalTheme({ colorMode: /** @type {any} */ (params().get('mode') ?? 'auto') }); } },
};

/** In-app navigation: the last path segment of the target is the route; the hash carries it here. */
export const router = {
  navigate: async (to) => {
    // The Jira surfaces navigate with a target object; its path is the route.
    if (typeof to === 'object') { location.hash = String(/** @type {any} */ (to).path ?? 'inbox').replace(/^\//, ''); return; }
    const u = new URL(to);
    const route = u.pathname.split('/').filter(Boolean).pop() ?? 'inbox';
    location.hash = `${route}${linkQuery(u.searchParams).replace(/^\?/, '&')}`;
  },
  open: async (to) => { window.open(to, '_blank', 'noopener'); },
  reload: async () => location.reload(),
};

window.addEventListener('hashchange', () => location.reload());

/** No Rovo and no Automation host on the local server. */
export const rovo = { isEnabled: async () => false, open: async () => {} };
export const events = { on: async () => ({ unsubscribe() {} }) };

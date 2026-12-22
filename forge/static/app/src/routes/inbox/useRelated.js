// "Possibly already in Jira" (`jira.related`): the look-alike issues of the selected open card, fetched lazily like the
// triage history - after a short pause so holding j/k does not call, once per card, cached for the page's life. The Merge
// dialog reads the same cache, so `m` then `1`-`3` merges into a look-alike without a second search.
import { useCallback, useEffect, useState } from 'react';
import { call } from '../../api.js';

/** @typedef {{issues: {key: string, title: string, url: string, status?: string, shared: string[]}[], cited: {key: string, url?: string}[]}} Related */

/** card ref -> its look-alikes, once loaded. @type {Map<string, Related>} */
export const relatedCache = new Map();

/**
 * @param {any} card  the selected card (only an open one is searched)
 * @returns {{related: Related | 'loading' | 'error' | undefined, retry: () => void}}
 */
export function useRelated(card) {
  const ref = card && card.status === 'open' ? card.ref : '';
  const [failed, setFailed] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [, bump] = useState(0);
  useEffect(() => {
    setFailed('');
    if (!ref || relatedCache.has(ref)) return undefined;
    let live = true;
    const t = setTimeout(() => {
      call('jira.related', { ref }).then(
        (r) => { relatedCache.set(ref, { issues: r.issues ?? [], cited: r.cited ?? [] }); if (live) bump((n) => n + 1); },
        () => { if (live) setFailed(ref); },
      );
    }, 180);
    return () => { live = false; clearTimeout(t); };
  }, [ref, attempt]);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  if (!ref) return { related: undefined, retry };
  return { related: relatedCache.get(ref) ?? (failed === ref ? 'error' : 'loading'), retry };
}

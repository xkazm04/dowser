// Learning, "All projects": the portfolio view across every inbox the viewer may open. One `reflect.data` call per
// inbox (the same data the per-project page reads), summed into company-wide numbers, the lens yield across projects
// and one row per project. Picking a row opens that project's own Learning page. Nothing here writes.
import React from 'react';
import { call } from '../../api.js';
import { ErrorState, useAsync } from '../../components/ui.jsx';
import { LENSES, LENS_LABELS, REASON_LABELS, formatDay } from '../../components/labels.js';
import { LensDot } from '../inbox/parts.jsx';

/** @param {any[]} xs @param {(x: any) => number} f */
const sum = (xs, f) => xs.reduce((n, x) => n + (f(x) || 0), 0);
const pct = (/** @type {number} */ a, /** @type {number} */ b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '-');

/**
 * @param {{inboxes: any[], onOpen: (projectKey: string) => void}} props
 */
export function Portfolio({ inboxes, onOpen }) {
  const keys = inboxes.map((i) => i.project_key);
  const r = useAsync(async () => {
    const rows = await Promise.all(keys.map(async (k) => {
      try { return { key: k, data: await call('reflect.data', { project_key: k }) }; } catch (e) { return { key: k, error: e }; }
    }));
    return rows;
  }, [keys.join('|')]);
  if (r.status === 'loading') return <div className="dw-skel dw-skel-card" role="status" aria-label="Loading every project" style={{ margin: 32 }} />;
  if (r.status === 'error') return <ErrorState what="The portfolio" error={r.error} onRetry={r.reload} />;
  const rows = r.data.map((x) => ({ ...x, inbox: inboxes.find((i) => i.project_key === x.key) }));
  const ok = rows.filter((x) => x.data);

  // company-wide numbers
  const yieldAll = LENSES.map((lens) => {
    const ys = ok.map((x) => (x.data.lens_yield ?? []).find((y) => y.lens === lens)).filter(Boolean);
    return { lens, proposed: sum(ys, (y) => y.proposed), accepted: sum(ys, (y) => y.accepted) };
  }).filter((y) => y.proposed > 0);
  const proposed = sum(yieldAll, (y) => y.proposed);
  const accepted = sum(yieldAll, (y) => y.accepted);
  const open = sum(rows, (x) => x.inbox?.open ?? 0);
  const learned = sum(ok, (x) => (x.data.rules ?? []).filter((u) => u.state === 'accepted').length);
  const offered = sum(ok, (x) => (x.data.rules ?? []).filter((u) => u.state === 'offered').length);
  const byReason = new Map();
  for (const x of ok) for (const j of x.data.rejects ?? []) byReason.set(j.reason, (byReason.get(j.reason) ?? 0) + j.count);
  const rejects = [...byReason.values()].reduce((n, v) => n + v, 0);
  const topReason = [...byReason.entries()].sort((a, b) => b[1] - a[1])[0];
  const best = [...yieldAll].filter((y) => y.proposed >= 2).sort((a, b) => b.accepted / b.proposed - a.accepted / a.proposed)[0];

  return (
    <div className="dwr-port">
      <div className="dwr-kpis" aria-hidden="true">
        <div className="dwr-kpi dwr-kpi--brand">
          <span className="dwr-kpi__label">Projects</span>
          <span className="dwr-kpi__value">{rows.length}</span>
          <span className="dwr-kpi__note">{open} open proposals waiting</span>
        </div>
        <div className="dwr-kpi dwr-kpi--good">
          <span className="dwr-kpi__label">Accepted, all projects</span>
          <span className="dwr-kpi__value">{pct(accepted, proposed)}</span>
          <span className="dwr-kpi__note">{accepted} of {proposed} proposals</span>
        </div>
        <div className="dwr-kpi">
          <span className="dwr-kpi__label">Rules learned</span>
          <span className="dwr-kpi__value">{learned}</span>
          <span className="dwr-kpi__note">{offered > 0 ? `${offered} more suggested` : 'from repeated decisions'}</span>
        </div>
        <div className="dwr-kpi">
          <span className="dwr-kpi__label">Top reason to say no</span>
          <span className="dwr-kpi__value dwr-kpi__value--text">{topReason ? (REASON_LABELS[topReason[0]] ?? topReason[0]) : 'None yet'}</span>
          <span className="dwr-kpi__note">{topReason ? `${topReason[1]} of ${rejects} rejects` : 'No rejects yet'}</span>
        </div>
      </div>

      <section className="dwr-sec dwr-port__sec" aria-label="Lens yield across projects">
        <h2 className="dwr-sec__h">What each lens is worth, across projects</h2>
        <p className="dwr-sec__hint">{best ? <><strong>{LENS_LABELS[best.lens]}</strong> converts best: {best.accepted} of {best.proposed} accepted.</> : 'Accept or reject a few proposals to see which lens pays off.'}</p>
        <ul className="dwr-port__yield">
          {yieldAll.map((y) => (
            <li key={y.lens}>
              <span className="dwr-port__lens"><LensDot lens={y.lens} />{LENS_LABELS[y.lens] ?? y.lens}</span>
              <span className="dwr-port__bar" aria-hidden="true"><span className={`dwr-port__fill dwr-port__fill--${y.lens}`} style={{ width: y.accepted > 0 ? `${Math.max(3, Math.round((y.accepted / y.proposed) * 100))}%` : 0 }} /></span>
              <span className="dwr-port__n"><strong>{pct(y.accepted, y.proposed)}</strong> <span className="dwr-muted">{y.accepted} of {y.proposed}</span></span>
            </li>
          ))}
        </ul>
      </section>

      <section className="dwr-sec dwr-port__sec" aria-label="Projects">
        <h2 className="dwr-sec__h">Projects</h2>
        <p className="dwr-sec__hint">One inbox per repository. Open a project for its own learning, rules and outcomes.</p>
        <table className="dwr-port__table">
          <thead>
            <tr><th scope="col">Project</th><th scope="col">Open</th><th scope="col">Accepted</th><th scope="col">Lens mix</th><th scope="col">Rules</th><th scope="col">Last scan</th></tr>
          </thead>
          <tbody>
            {rows.map((x) => {
              const ys = x.data?.lens_yield ?? [];
              const p = sum(ys, (y) => y.proposed);
              const a = sum(ys, (y) => y.accepted);
              const latest = (x.data?.pushes ?? [])[0];
              return (
                <tr key={x.key}>
                  <th scope="row">
                    <button type="button" className="dwr-port__open" onClick={() => onOpen(x.key)}>{x.inbox?.repo_url ? x.inbox.repo_url.replace(/^https?:\/\/(www\.)?/, '') : x.key}</button>
                    {x.inbox?.sample && <span className="dw-lozenge dw-lozenge--sample" style={{ marginLeft: 8 }}>Sample</span>}
                  </th>
                  <td className="dwr-port__num">{x.inbox?.open ?? 0}</td>
                  <td className="dwr-port__num">{x.error ? <span className="dwr-muted">could not load</span> : <>{pct(a, p)} <span className="dwr-muted">{a}/{p}</span></>}</td>
                  <td>
                    <span className="dwr-port__mix" aria-label={ys.map((y) => `${LENS_LABELS[y.lens]} ${y.proposed}`).join(', ')}>
                      {ys.filter((y) => y.proposed > 0).map((y) => <span key={y.lens} className={`dwr-port__fill--${y.lens}`} style={{ flex: y.proposed }} title={`${LENS_LABELS[y.lens]}: ${y.proposed}`} />)}
                    </span>
                  </td>
                  <td className="dwr-port__num">{(x.data?.rules ?? []).filter((u) => u.state === 'accepted').length}</td>
                  <td className="dwr-muted">{latest ? formatDay(latest.at) : 'No scan yet'}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}

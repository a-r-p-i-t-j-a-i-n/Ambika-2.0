// FMS Doer Tracker (was "PC Dashboard" / Doer Pulse): what every doer owes across Purchase FMS and
// O2D, grouped by doer, most overdue first. READ-ONLY: built from the existing
// task lists (store/api/pcDashboardApi.js → ./pcModel.js). "Open task" only
// navigates to the step's own screen; nothing on this page writes anything.
import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Drawer, Skeleton } from '@mui/material';
import { useSnackbar } from 'notistack';
import { useGetPcDashboardSourceQuery } from '../../store/api/pcDashboardApi';
import { SYSTEMS, buildTasks, groupByDoer, SORTS, matchStatus, delayText, UNASSIGNED } from './pcModel';
import { PCD_CSS } from './pcStyles';
import { markCameFromTracker } from './trackerReturn';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const fmtD = (d) => (d ? `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}` : '—');
const fmtDT = (d) => (d ? `${fmtD(d)}, ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}` : '—');
const fmtDay = (d) => `${WD[d.getDay()]}, ${d.getDate()} ${MON[d.getMonth()]}`;
const iso = (d) => (d ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '');
const monthLabel = (k) => { const [y, m] = k.split('-').map(Number); return `${MON[m - 1]} ${y}`; };
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const initials = (n) => String(n || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '?';

const STATUS_PILL = { Overdue: 'p-bad', 'Due today': 'p-today', Pending: 'p-pend', Completed: 'p-ok', 'Completed late': 'p-late' };
const SYS_PILL = { pfms: 'p-pfms', o2d: 'p-o2d' };
const STATUS_OPTS = [
  ['all', 'All'], ['pending', 'Pending'], ['overdue', 'Overdue'], ['today', 'Due today'],
  ['completed', 'Completed'], ['ontime', 'On time'], ['late', 'Completed late'],
];
const SORT_OPTS = [['latest', 'Latest first'], ['oldest', 'Oldest first'], ['due', 'Due soonest'], ['overdue', 'Most overdue']];
// Rows per page — same control as Item History Master: a preset, All, or any number.
const PER_PRESETS = [10, 25, 50, 100];
const ALL_ROWS = 100000;
function RowsPer({ value, onChange }) {
  const [custom, setCustom] = useState(!PER_PRESETS.includes(value) && value !== ALL_ROWS);
  const [txt, setTxt] = useState(String(value));
  return (
    <span className="rpp">
      <label htmlFor="pcd-per">Rows per page</label>
      <select
        id="pcd-per" data-testid="pcd-per" value={custom ? 'custom' : String(value)}
        onChange={(e) => {
          const v = e.target.value;
          if (v === 'custom') { setCustom(true); setTxt(String(value === ALL_ROWS ? 25 : value)); return; }
          setCustom(false); onChange(Number(v));
        }}
      >
        {PER_PRESETS.map((n) => <option key={n} value={n}>{n}</option>)}
        <option value={ALL_ROWS}>All</option>
        <option value="custom">Custom…</option>
      </select>
      {custom && (
        <input
          type="number" min={1} max={1000} value={txt} data-testid="pcd-per-custom" aria-label="Custom rows per page"
          onChange={(e) => { setTxt(e.target.value); const n = Math.floor(Number(e.target.value)); if (n >= 1 && n <= 1000) onChange(n); }}
        />
      )}
    </span>
  );
}
const COLS = ['S.No', 'Reference', 'System', 'Task', 'FMS Step No.', 'Doer', 'Assigned by', 'Assigned on', 'Due date', 'Status', 'Delay', 'View'];

const I = {
  search: 'M11 4a7 7 0 110 14 7 7 0 010-14zM21 21l-4.3-4.3',
  dl: 'M12 4v11M7 10l5 5 5-5M4 20h16',
  refresh: 'M21 12a9 9 0 11-2.6-6.4M21 4v5h-5',
  x: 'M6 6l12 12M18 6L6 18',
  pulse: 'M3 12h4l3-7 4 14 3-7h4',
  open: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 01-1 1H5a1 1 0 01-1-1V7a1 1 0 011-1h5',
};
const Icon = ({ d, size = 16 }) => <svg className="ic" viewBox="0 0 24 24" style={{ width: size, height: size }} aria-hidden="true"><path d={d} /></svg>;

function download(name, rows) {
  const csv = rows.map((r) => r.map((c) => `"${String(c == null ? '' : c).replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([String.fromCharCode(0xfeff) + csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const DEFAULTS = { q: '', sys: 'all', step: '', doer: '', status: 'all', sort: 'latest' };
// Filters, month, page and rows-per-page are kept for this browser tab, so
// opening a step and coming back keeps exactly what was picked.
const SAVE_KEY = 'fmsDoerTracker.view';
const loadView = () => {
  try { return JSON.parse(sessionStorage.getItem(SAVE_KEY) || 'null') || {}; } catch { return {}; }
};

export default function PcDashboard() {
  const navigate = useNavigate();
  const { enqueueSnackbar } = useSnackbar();
  const { data, isLoading, isFetching, isError, refetch } = useGetPcDashboardSourceQuery(undefined, {
    pollingInterval: 120000, skipPollingIfUnfocused: true,
  });

  // "Now" ticks over so Overdue / Due today stay right without a reload.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 60000); return () => clearInterval(t); }, []);

  const [saved] = useState(loadView);
  const [F, setF] = useState(() => ({ ...DEFAULTS, ...(saved.F || {}) }));
  const [month, setMonth] = useState(() => saved.month || 'all');
  const [page, setPage] = useState(() => Number(saved.page) || 1);
  const [per, setPer] = useState(() => Number(saved.per) || 25);
  useEffect(() => {
    try { sessionStorage.setItem(SAVE_KEY, JSON.stringify({ F, month, page, per })); } catch { /* storage off — filters just reset */ }
  }, [F, month, page, per]);
  const [openId, setOpenId] = useState(null);
  const set = (patch) => { setF((s) => ({ ...s, ...patch })); setPage(1); };

  const tasks = useMemo(() => buildTasks(data, now), [data, now]);
  const months = useMemo(() => [...new Set(tasks.map((t) => t.month).filter(Boolean))].sort().reverse(), [tasks]);
  const doers = useMemo(() => {
    const m = new Map();
    tasks.forEach((t) => (t.doers.length ? t.doers : [UNASSIGNED]).forEach((d) => m.set(d.id, d.name)));
    return [...m.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name));
  }, [tasks]);
  const steps = useMemo(() => {
    const m = new Map();
    tasks.filter((t) => F.sys === 'all' || t.sys === F.sys).forEach((t) => m.set(`${t.sys}|${t.step}`, { sys: t.sys, step: t.step, name: t.stepName }));
    const num = (s) => s.split(/[^0-9]+/).filter(Boolean).map(Number);
    return [...m.entries()].map(([k, v]) => ({ k, ...v })).sort((a, b) => a.sys.localeCompare(b.sys) || (num(a.step)[0] - num(b.step)[0]) || (num(a.step)[1] || 0) - (num(b.step)[1] || 0) || a.step.localeCompare(b.step));
  }, [tasks, F.sys]);

  // Month: every month by default; a picked month with no tasks falls back to all.
  const monthSel = month === 'all' || months.includes(month) ? month : 'all';

  const pass = (t, { status = true } = {}) => {
    if (F.sys !== 'all' && t.sys !== F.sys) return false;
    if (monthSel !== 'all' && t.month !== monthSel) return false;
    if (F.doer && !(t.doers.length ? t.doers.some((d) => d.id === F.doer) : F.doer === UNASSIGNED.id)) return false;
    if (F.step && `${t.sys}|${t.step}` !== F.step) return false;
    const q = F.q.trim().toLowerCase();
    if (q && ![t.ref, t.title, t.step, t.stepName, t.party, t.by, ...t.doers.map((d) => d.name)].join(' ').toLowerCase().includes(q)) return false;
    return !status || matchStatus(t, F.status);
  };
  const base = tasks.filter((t) => pass(t, { status: false }));
  const list = base.filter((t) => matchStatus(t, F.status));
  // With one doer picked, show only that doer's group (a shared task appears once).
  const groups = groupByDoer(list, SORTS[F.sort]).filter((g) => !F.doer || g.key === F.doer);
  // Pages count TASK ROWS (25 by default), doer by doer. A doer whose rows run
  // on to the next page gets its header again there, marked "continued".
  const flat = groups.flatMap((g) => g.items.map((t, i) => ({ g, t, i })));
  const pages = Math.max(1, Math.ceil(flat.length / per));
  const pg = Math.min(page, pages);
  const start = (pg - 1) * per;
  const pageRows = flat.slice(start, start + per);
  const slice = [];
  pageRows.forEach((r, i) => {
    const last = slice[slice.length - 1];
    if (last && last.g === r.g) last.rows.push({ ...r, n: start + i + 1 });
    else slice.push({ g: r.g, cont: r.i > 0, rows: [{ ...r, n: start + i + 1 }] });
  });

  const k = {
    total: base.length,
    pending: base.filter((t) => !t.done).length,
    done: base.filter((t) => t.done).length,
    late: base.filter((t) => t.late).length,
    od: base.filter((t) => t.od).length,
    today: base.filter((t) => t.today).length,
  };
  const tiles = [
    { st: 'all', cls: 'k-blue', label: 'Total tasks', val: k.total, sub: monthSel === 'all' ? 'All months' : monthLabel(monthSel) },
    { st: 'pending', cls: 'k-amber', label: 'Pending', val: k.pending, sub: `${k.total ? Math.round((k.pending / k.total) * 100) : 0}% of tasks` },
    { st: 'completed', cls: 'k-green', label: 'Completed', val: k.done, sub: `${k.done - k.late} on time` },
    { st: 'overdue', cls: 'k-rose', label: 'Overdue', val: k.od, sub: 'past due date' },
    { st: 'today', cls: 'k-yellow', label: 'Due today', val: k.today, sub: fmtDay(now) },
    { st: 'late', cls: 'k-orange', label: 'Completed late', val: k.late, sub: 'done after due' },
  ];
  const sysLabel = F.sys === 'all' ? 'All systems' : SYSTEMS[F.sys].name;
  const dirty = F.q || F.sys !== 'all' || F.step || F.doer || F.status !== 'all' || F.sort !== 'latest' || monthSel !== 'all';

  const reset = () => { setF(DEFAULTS); setMonth('all'); setPage(1); };
  const setStatus = (st) => set({ status: F.status === st && st !== 'all' ? 'all' : st });

  const exportCsv = () => {
    const rows = list.slice().sort(SORTS[F.sort]);
    download(`fms-doer-tracker-${iso(now)}.csv`, [['S.No', 'Reference', 'System', 'Task', 'FMS Step No.', 'Step', 'Party', 'Doer', 'Assigned by', 'Assigned on', 'Due date', 'Status', 'Completed on', 'Completed by', 'Delay']]
      .concat(rows.map((t, i) => [i + 1, t.ref, SYSTEMS[t.sys].name, t.title, t.step, t.stepName, t.party, t.doers.map((d) => d.name).join(', ') || 'Unassigned', t.by,
        iso(t.on), iso(t.due), t.status, iso(t.doneOn), t.doneBy, delayText(t.delayMs)])));
    enqueueSnackbar(`Exported ${plural(rows.length, 'task')}`, { variant: 'success' });
  };

  const delayCell = (t) => {
    if (t.od) return <b className="txt-bad">{delayText(t.delayMs)}</b>;
    if (t.late) return <span className="txt-late">{delayText(t.delayMs)} late</span>;
    return '—';
  };

  const rowOf = (t, n) => (
      <tr
        key={`${t.id}-${n}`} className={`click ${t.od ? 'r-od' : t.today ? 'r-today' : t.late ? 'r-late' : ''}`} tabIndex={0}
        title={`Open ${SYSTEMS[t.sys].name} step ${t.step} · ${t.stepName}`} data-testid="pcd-row"
        onClick={() => goStep(t)} onKeyDown={(e) => { if (e.key === 'Enter') goStep(t); }}
      >
        <td className="c">{n}</td>
        <td><span className="tid">{t.ref}</span></td>
        <td><span className={`pill ${SYS_PILL[t.sys]}`}>{SYSTEMS[t.sys].short}</span></td>
        <td className="tt"><span className="ttl">{t.stepName}</span><span className="note-s">{t.party || '—'}{t.done && t.doneOn ? ` · Closed ${fmtD(t.doneOn)}` : ''}</span></td>
        <td><span className="step">{t.step || '—'}</span></td>
        <td><b>{t.doers.map((d) => d.name).join(', ') || 'Unassigned'}</b></td>
        <td>{t.by}</td>
        <td>{fmtD(t.on)}</td>
        <td className={t.od ? 'txt-bad' : ''}>{fmtD(t.due)}</td>
        <td><span className={`pill ${STATUS_PILL[t.status]}`}>{t.status}</span></td>
        <td>{delayCell(t)}</td>
        <td><button type="button" className="viewbtn" onClick={(e) => { e.stopPropagation(); setOpenId(t.id); }} onKeyDown={(e) => e.stopPropagation()} aria-label={`View ${t.ref}`}>View</button></td>
      </tr>
  );
  // Row click → that FMS step's page: Purchase FMS opened on the step (1.01
  // Purchase Indents, 1.04 Purchase Orders …) or the O2D Step Board on the
  // step. "Open task" in the View panel still goes to the item itself.
  const goStep = (t) => { if (t.page) { markCameFromTracker(); navigate(t.page); } else setOpenId(t.id); };

  const open = tasks.find((t) => t.id === openId) || null;
  const nextAction = (t) => {
    const who = t.doers.map((d) => d.name).join(', ') || 'the doer (no doer assigned yet)';
    if (t.done) return 'Closed. No action needed.';
    if (t.od) return `Follow up with ${who} today, ${delayText(t.delayMs)} past due.`;
    if (t.today) return `Due today. Confirm completion with ${who}.`;
    if (!t.due) return `Open, no due date set. Check with ${who}.`;
    return `Due in ${delayText(t.due - now) || 'under an hour'}.`;
  };

  return (
    <div className="pcd" data-testid="pc-dashboard">
      <style>{PCD_CSS}</style>
      <div className="topbar">
        <div className="tic"><Icon d={I.pulse} size={20} /></div>
        <div className="ttlblock">
          <h1>FMS Doer Tracker</h1>
          <p>Doer Pulse · See what every doer owes. Follow up. Close on time.</p>
        </div>
        <label className="search">
          <Icon d={I.search} />
          <input value={F.q} onChange={(e) => set({ q: e.target.value })} placeholder="Search doer, reference, step, party…" aria-label="Search doers or tasks" data-testid="pcd-search" />
        </label>
        <button type="button" className="btn out" onClick={() => refetch()} disabled={isFetching} title="Reload tasks"><Icon d={I.refresh} size={14} />{isFetching ? 'Refreshing…' : 'Refresh'}</button>
      </div>

      {data?.failed?.pfms && <div className="note">Purchase FMS tasks could not be loaded (you may not have access). Showing O2D only.</div>}
      {data?.failed?.o2d && <div className="note">O2D tasks could not be loaded (you may not have access). Showing Purchase FMS only.</div>}
      {data?.capped && <div className="note">Showing the first 10,000 Purchase FMS tasks.</div>}

      {isLoading && (
        <div>
          <div className="kpis">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} variant="rounded" height={62} sx={{ borderRadius: '14px' }} />)}</div>
          <Skeleton variant="rounded" height={420} sx={{ borderRadius: '16px' }} />
        </div>
      )}
      {isError && !isLoading && (
        <div className="card"><div className="empty">Could not load tasks. <button type="button" className="linkbtn inline" onClick={() => refetch()}>Try again</button></div></div>
      )}

      {!isLoading && !isError && (
        <>
          <div className="kpis" data-testid="pcd-kpis">
            {tiles.map((t) => (
              <button type="button" key={t.st} className={`kpi ${t.cls} ${F.status === t.st ? 'on' : ''}`} onClick={() => setStatus(t.st)} aria-pressed={F.status === t.st} title={`Show ${t.label}`} data-testid={`pcd-kpi-${t.st}`}>
                <span className="lb"><span className="dot" /><span className="lt">{t.label}</span></span>
                <span className="row"><span className="nv">{t.val}</span><span className="sb">{t.sub}</span></span>
              </button>
            ))}
          </div>

          <div className="card">
            <div className="filters" data-testid="pcd-filters">
              <label className="fld sys"><span className="lbl">System</span>
                <select value={F.sys} onChange={(e) => set({ sys: e.target.value, step: '' })} aria-label="Filter by system" data-testid="pcd-f-sys">
                  <option value="all">All systems</option>
                  {Object.values(SYSTEMS).map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
                </select>
              </label>
              <label className="fld"><span className="lbl">Doer</span>
                <select value={F.doer} onChange={(e) => set({ doer: e.target.value })} aria-label="Filter by doer" data-testid="pcd-f-doer">
                  <option value="">All doers</option>
                  {doers.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </label>
              <label className="fld wide"><span className="lbl">FMS Step</span>
                <select value={F.step} onChange={(e) => set({ step: e.target.value })} aria-label="Filter by FMS step" data-testid="pcd-f-step">
                  <option value="">All steps</option>
                  {steps.map((s) => <option key={s.k} value={s.k}>{F.sys === 'all' ? `${SYSTEMS[s.sys].short} ` : ''}{s.step} · {s.name}</option>)}
                </select>
              </label>
              <label className="fld"><span className="lbl">Status</span>
                <select value={F.status} onChange={(e) => set({ status: e.target.value })} aria-label="Filter by status" data-testid="pcd-f-status">
                  {STATUS_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
              <label className="fld"><span className="lbl">Sort</span>
                <select value={F.sort} onChange={(e) => set({ sort: e.target.value })} aria-label="Sort tasks" data-testid="pcd-f-sort">
                  {SORT_OPTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
              <label className="fld"><span className="lbl">Month</span>
                <select value={monthSel} onChange={(e) => { setMonth(e.target.value); setPage(1); }} aria-label="Filter by month" data-testid="pcd-f-month">
                  <option value="all">All months</option>
                  {months.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
                </select>
              </label>
              {dirty && <button type="button" className="clear" onClick={reset}>Clear filters</button>}
            </div>

            <div className="lhead">
              <div>
                <h2>Tasks by doer</h2>
                <div className="sub">{sysLabel} · most overdue doer first</div>
              </div>
              <div className="r">
                <span className="cnt-txt" data-testid="pcd-count">{plural(list.length, 'task')}</span>
                <button type="button" className="btn" onClick={exportCsv} disabled={!list.length} data-testid="pcd-export"><Icon d={I.dl} size={14} />Export raw data</button>
              </div>
            </div>

            <div className="tw" data-testid="pcd-list">
              {!groups.length ? (
                <div className="empty">No tasks match these filters. <button type="button" className="linkbtn inline" onClick={reset}>Clear filters</button></div>
              ) : (
                <table>
                  <thead><tr>{COLS.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                  {slice.map(({ g, cont, rows }) => {
                    return (
                      <tbody key={g.key} data-testid="pcd-group">
                        <tr className="ghead"><td colSpan={COLS.length}>
                          <div className="gh">
                            <span className="av">{g.key === UNASSIGNED.id ? '—' : initials(g.name)}</span>
                            <div className="gname"><b>{g.name}</b>{cont && <span>(continued)</span>}</div>
                            <div className="gpills">
                              <span className="pill cnt">{plural(g.total, 'task')}</span>
                              <span className="pill p-pend">{g.pending} pending</span>
                              <span className="pill p-bad">{g.overdue} overdue</span>
                              <span className="pill p-ok">{g.completed} completed</span>
                            </div>
                          </div>
                        </td></tr>
                        {rows.map((r) => rowOf(r.t, r.n))}
                      </tbody>
                    );
                  })}
                </table>
              )}
            </div>

            <div className="pager" data-testid="pcd-pager">
              <span>{flat.length ? `Showing ${start + 1}–${Math.min(flat.length, start + per)} of ${plural(flat.length, 'row')} · ${plural(groups.length, 'doer')}` : 'Showing 0 rows'}</span>
              <RowsPer value={per} onChange={(n) => { setPer(n); setPage(1); }} />
              <span className="pg">
                <button type="button" className="pbtn" disabled={pg <= 1} onClick={() => setPage(1)} aria-label="First page">«</button>
                <button type="button" className="pbtn" disabled={pg <= 1} onClick={() => setPage(pg - 1)} aria-label="Previous page">‹ Prev</button>
                <span className="pgt">Page {pg} of {pages}</span>
                <button type="button" className="pbtn" disabled={pg >= pages} onClick={() => setPage(pg + 1)} aria-label="Next page">Next ›</button>
                <button type="button" className="pbtn" disabled={pg >= pages} onClick={() => setPage(pages)} aria-label="Last page">»</button>
              </span>
            </div>
          </div>
        </>
      )}

      <Drawer anchor="right" open={!!open} onClose={() => setOpenId(null)} PaperProps={{ sx: { width: { xs: '100%', sm: 560 } }, 'aria-labelledby': 'pcd-drw-title' }}>
        {open && (
          <div className="pcd drw" data-testid="pcd-panel">
            <style>{PCD_CSS}</style>
            <div className="dh">
              <h3 id="pcd-drw-title">{open.ref}</h3>
              <button type="button" className="x" onClick={() => setOpenId(null)} aria-label="Close"><Icon d={I.x} /></button>
            </div>
            <div className="db">
              <div className="dtitle">{open.title}</div>
              <div className="dpills">
                <span className={`pill ${SYS_PILL[open.sys]}`}>{SYSTEMS[open.sys].name}</span>
                <span className={`pill ${STATUS_PILL[open.status]}`}>{open.status}</span>
              </div>
              <div className="nextbox"><b>Next action</b><span>{nextAction(open)}</span></div>
              <dl className="kv">
                <div><dt>Reference</dt><dd><span className="tid">{open.ref}</span></dd></div>
                <div><dt>{SYSTEMS[open.sys].party}</dt><dd>{open.party || '—'}</dd></div>
                <div><dt>FMS step</dt><dd>{open.step} · {open.stepName}</dd></div>
                <div><dt>Doer</dt><dd>{open.doers.map((d) => d.name).join(', ') || 'Unassigned'}</dd></div>
                <div><dt>Assigned by</dt><dd>{open.by}</dd></div>
                <div><dt>Assigned on</dt><dd>{fmtDT(open.on)}</dd></div>
                <div><dt>Due date</dt><dd className={open.od ? 'txt-bad' : ''}>{fmtDT(open.due)}</dd></div>
                <div><dt>Completed on</dt><dd>{open.done ? fmtDT(open.doneOn) : '—'}</dd></div>
                <div><dt>Completed by</dt><dd>{open.doneBy || '—'}</dd></div>
                <div><dt>Delay</dt><dd>{open.od ? `${delayText(open.delayMs)} overdue` : open.late ? `${delayText(open.delayMs)} late` : '—'}</dd></div>
              </dl>
              <h4>Timeline</h4>
              <ul className="tl">
                {open.timeline.map((h, i) => <li key={i}><span className="tdot" /><b>{fmtDT(h.d)}</b><span>{h.t}</span></li>)}
              </ul>
            </div>
            <div className="df">
              <button type="button" className="btn out" onClick={() => setOpenId(null)}>Close</button>
              {open.link && <button type="button" className="btn" onClick={() => { markCameFromTracker(); navigate(open.link); }} data-testid="pcd-open-task"><Icon d={I.open} size={14} />Open task</button>}
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}

// Item History Master — charts (recharts, the same library Pricing Analytics
// uses). Fixed heights so every card lines up. Every part that names a vendor,
// item or month is clickable when the page passes a handler. Display only.
import React from 'react';
import {
  ResponsiveContainer, LineChart as RLineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  BarChart, Bar, LabelList, PieChart, Pie, Cell,
} from 'recharts';

const GRID = '#e8eef6';
const AXIS = '#64748b';
const tick = { fontSize: 11, fill: AXIS, fontWeight: 700 };
const fmtShort = (t) => new Date(t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
const fmtLong = (t) => new Date(t).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

const TipBox = ({ title, rows, hint }) => (
  <div className="ih-tip">
    <div className="tt">{title}</div>
    {rows.map((r) => (
      <div key={r.name} className="tr"><i style={{ background: r.color }} /><span>{r.name}</span><b>{r.value}</b></div>
    ))}
    {hint && <div className="tr" style={{ marginTop: 4, fontStyle: 'italic' }}>{hint}</div>}
  </div>
);

// Rate / index trend — one line per series. Each receipt gets its own slot on
// the x-axis (labelled with its date), so two receipts on the same day are two
// points side by side instead of a vertical line.
export function TrendChart({ series, yFmt, height = 260, onSeries }) {
  const live = series.filter((s) => s.pts.length);
  const pts = live.flatMap((s) => s.pts);
  if (!pts.length) return <div className="ih-empty" style={{ height }}>No receipts in this period.</div>;
  const order = live.flatMap((s, si) => s.pts.map((p, pi) => ({ t: p.x.getTime(), k: `${si}:${pi}` })))
    .sort((a, b) => a.t - b.t || a.k.localeCompare(b.k));
  const slot = new Map(order.map((o, i) => [o.k, i]));
  const slotDate = order.map((o) => o.t);
  const n = order.length;
  const tickStep = Math.max(1, Math.ceil(n / 8));
  const ticks = slotDate.map((_, i) => i).filter((i) => i % tickStep === 0 || i === n - 1);
  const ys = pts.map((p) => p.y);
  const lo = Math.min(...ys); const hi = Math.max(...ys);
  const pad = (hi - lo) * 0.2 || Math.abs(hi) * 0.1 || 1;
  const domainY = [Math.max(0, lo - pad), hi + pad];
  const single = live.every((s) => s.pts.length < 2);
  // One row per x-slot; each row carries only the series that has a receipt in
  // that slot (`s{n}` value + `r{n}` label), so the tooltip never shows another
  // series' rate. connectNulls joins each series across the empty slots.
  const rows = slotDate.map((t, i) => ({ i, t }));
  live.forEach((s, si) => s.pts.forEach((p, pi) => {
    const row = rows[slot.get(`${si}:${pi}`)];
    row[`s${si}`] = p.y; row[`r${si}`] = p.raw;
  }));
  return (
    <div className="ih-chart">
      <ResponsiveContainer width="100%" height={height}>
        <RLineChart data={rows} margin={{ top: 14, right: 18, left: 0, bottom: 0 }}>
          <CartesianGrid stroke={GRID} strokeDasharray="3 4" vertical={false} />
          <XAxis dataKey="i" type="number" domain={[-0.5, n - 0.5]} ticks={ticks} tickFormatter={(i) => (slotDate[i] != null ? fmtShort(slotDate[i]) : '')} tick={tick} axisLine={{ stroke: '#cbd5e1' }} tickLine={false} allowDecimals={false} />
          <YAxis domain={domainY} tickFormatter={yFmt} tick={tick} axisLine={false} tickLine={false} width={72} tickCount={5} />
          <Tooltip
            cursor={{ stroke: '#94a3b8', strokeDasharray: '4 4' }}
            content={({ active, payload }) => {
              const hit = (payload || []).filter((p) => p.value != null);
              if (!active || !hit.length) return null;
              return <TipBox title={fmtLong(hit[0].payload.t)} rows={hit.map((p) => ({ name: p.name, color: p.color, value: p.payload[`r${p.dataKey.slice(1)}`] }))} />;
            }}
          />
          {live.map((s, si) => (
            <Line
              key={s.name} name={s.name} dataKey={`s${si}`} connectNulls
              type="monotone" stroke={s.color} strokeWidth={3} isAnimationActive={false}
              dot={{ r: 5, fill: '#fff', stroke: s.color, strokeWidth: 2.6 }} activeDot={{ r: 7, fill: s.color, stroke: '#fff', strokeWidth: 2.5 }}
            />
          ))}
        </RLineChart>
      </ResponsiveContainer>
      <div className="lg">
        {live.map((s) => (onSeries && s.id
          ? <button type="button" key={s.name} onClick={() => onSeries(s.id)} title={`Open ${s.name}`}><i style={{ background: s.color }} />{s.name} ›</button>
          : <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>))}
        {single && <span className="hint">Only one receipt so far — the trend line appears after the next one.</span>}
      </div>
    </div>
  );
}

// Monthly bars — gradient columns, soft placeholders for empty months, value on
// top. Clicking a month opens that month's receipts.
export function MonthBars({ vals, labels, fmt, short, height = 260, onBar, gid = 'ihbar' }) {
  const data = vals.map((v, i) => ({ label: labels[i], v, i }));
  const any = vals.some((v) => v > 0);
  return (
    <div className="ih-chart">
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} margin={{ top: 24, right: 8, left: 8, bottom: 0 }}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#60a5fa" />
              <stop offset="100%" stopColor="#2563eb" />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={GRID} strokeDasharray="3 4" vertical={false} />
          <XAxis dataKey="label" tick={tick} axisLine={{ stroke: '#cbd5e1' }} tickLine={false} interval={0} />
          <YAxis hide domain={[0, (max) => (max > 0 ? max * 1.15 : 1)]} />
          <Tooltip
            cursor={{ fill: 'rgba(37,99,235,.08)' }}
            content={({ active, payload }) => (active && payload?.length
              ? <TipBox title={payload[0].payload.label} rows={[{ name: 'Total', color: '#3b82f6', value: fmt(payload[0].payload.v) }]} hint={onBar && payload[0].payload.v ? 'Click to open these receipts' : ''} />
              : null)}
          />
          <Bar
            dataKey="v" fill={`url(#${gid})`} radius={[7, 7, 0, 0]} maxBarSize={32} background={{ fill: '#f1f5f9', radius: 7 }} isAnimationActive={false}
            onClick={(d) => { if (onBar && d?.payload?.v) onBar(d.payload.i); }}
          >
            <LabelList dataKey="v" position="top" formatter={(v) => (v ? short(v) : '')} style={{ fontSize: 11, fontWeight: 800, fill: '#1e40af' }} />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
      <div className="lg">
        {any
          ? (onBar && <span className="hint">Click a month to open its receipts.</span>)
          : <span className="hint">Nothing received in the last 12 months.</span>}
      </div>
    </div>
  );
}

// Share donut + legend (value and % per slice). Clicking a slice or a legend
// row opens that vendor / item.
export function Donut({ slices, fmt, height = 260, onSlice }) {
  const total = slices.reduce((a, s) => a + s.value, 0);
  if (!total) return <div className="ih-empty" style={{ height }}>No receipts in this period.</div>;
  const click = (s) => { if (onSlice && s?.id) onSlice(s.id); };
  return (
    <div className="ih-donut" style={{ minHeight: height }}>
      <div className="dz">
        <ResponsiveContainer width={190} height={190}>
          <PieChart>
            <Pie
              data={slices} dataKey="value" nameKey="label" innerRadius={58} outerRadius={90} paddingAngle={slices.length > 1 ? 2 : 0}
              stroke="#fff" strokeWidth={2} isAnimationActive={false} onClick={(d) => click(d?.payload || d)} style={{ cursor: onSlice ? 'pointer' : 'default' }}
            >
              {slices.map((s) => <Cell key={s.label} fill={s.color} />)}
            </Pie>
            <Tooltip content={({ active, payload }) => (active && payload?.length
              ? <TipBox title={payload[0].name} rows={[{ name: `${((payload[0].value / total) * 100).toFixed(1)}%`, color: payload[0].payload.color, value: fmt(payload[0].value) }]} hint={onSlice ? 'Click to open' : ''} />
              : null)}
            />
          </PieChart>
        </ResponsiveContainer>
        <div className="dc"><span>Total</span><b>{fmt(total)}</b></div>
      </div>
      <ul className="ih-legend">
        {slices.map((s) => (
          <li
            key={s.label} className={onSlice && s.id ? 'click' : ''} onClick={() => click(s)} title={onSlice ? `Open ${s.label}` : s.label}
            onKeyDown={(e) => { if (e.key === 'Enter') click(s); }} tabIndex={onSlice && s.id ? 0 : undefined} role={onSlice && s.id ? 'button' : undefined}
          >
            <span className="sw" style={{ background: s.color }} />
            <span className="ln">{s.label}</span>
            <span className="lv">{fmt(s.value)}</span>
            <b>{((s.value / total) * 100).toFixed(1)}%</b>
            <span className="ch">{onSlice && s.id ? '›' : ''}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Analysis cards — an item with `onClick` becomes a clickable card.
export function Insights({ list }) {
  return (
    <ul className="ih-ins">
      {list.map((i) => (
        <li
          key={i.t} className={`${i.tone}${i.onClick ? ' click' : ''}`} onClick={i.onClick} title={i.onClick ? i.hint || 'Open' : undefined}
          onKeyDown={(e) => { if (i.onClick && e.key === 'Enter') i.onClick(); }} tabIndex={i.onClick ? 0 : undefined} role={i.onClick ? 'button' : undefined}
        >
          <div className="tx"><b>{i.t}</b><span className="v">{i.v}</span></div>
          {i.onClick && <span className="go">›</span>}
        </li>
      ))}
    </ul>
  );
}

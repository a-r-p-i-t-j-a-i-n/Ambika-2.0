// "← Back to FMS Doer Tracker" — a slim bar above the page you opened from the
// tracker (a row → Purchase FMS / O2D Step Board, or "Open task" → the item).
// Shown only when you came from the tracker; it stays while you move between
// steps on those pages and goes away once you leave them for anything else.
// The tracker keeps its filters (sessionStorage), so going back lands on the
// same view. Navigation only — nothing is written.
import React, { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { TRACKER_PATH, RETURN_PREFIXES, cameFromTracker, forgetTrackerReturn as forget } from './trackerReturn';

export default function ReturnToTracker() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const onTracker = pathname.startsWith(TRACKER_PATH);
  const inScope = RETURN_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const show = !onTracker && inScope && cameFromTracker();

  // Back on the tracker, or gone somewhere unrelated → no bar next time.
  useEffect(() => {
    if (onTracker || !inScope) forget();
  }, [onTracker, inScope]);

  if (!show) return null;
  return (
    <div
      data-testid="back-to-doer-tracker"
      style={{
        display: 'flex', alignItems: 'center', gap: 10, padding: '8px 16px',
        background: '#eef5ff', borderBottom: '1px solid #cfe0ff', fontSize: 13,
      }}
    >
      <button
        type="button"
        onClick={() => { forget(); navigate(TRACKER_PATH); }}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 6, height: 32, padding: '0 14px', borderRadius: 10,
          border: '1px solid #2563eb', background: '#2563eb', color: '#fff', fontWeight: 700, fontSize: 13, cursor: 'pointer',
          fontFamily: 'inherit', boxShadow: '0 4px 12px rgba(37,99,235,.25)',
        }}
      >
        <ArrowLeft size={16} />Back to FMS Doer Tracker
      </button>
      <span style={{ color: '#4b5a8a', fontWeight: 600 }}>Your filters are kept.</span>
    </div>
  );
}

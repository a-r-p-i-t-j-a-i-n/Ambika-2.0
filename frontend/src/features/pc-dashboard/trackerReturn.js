// Remembers (for this browser tab) that the user left FMS Doer Tracker for a
// step / item page, so that page can offer "← Back to FMS Doer Tracker".
const KEY = 'fmsDoerTracker.return';
export const TRACKER_PATH = '/fms/doer-tracker';
// Where the tracker sends you (step pages and the items behind a task).
export const RETURN_PREFIXES = ['/purchase-fms', '/procurement', '/o2d-fms', '/o2d'];

/** Call right before the tracker navigates away to a step / item. */
export const markCameFromTracker = () => {
  try { sessionStorage.setItem(KEY, String(Date.now())); } catch { /* storage off — no back bar */ }
};
export const cameFromTracker = () => {
  try { return !!sessionStorage.getItem(KEY); } catch { return false; }
};
export const forgetTrackerReturn = () => {
  try { sessionStorage.removeItem(KEY); } catch { /* ignore */ }
};

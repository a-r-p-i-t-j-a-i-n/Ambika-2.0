import { configureStore, isPlain } from '@reduxjs/toolkit';
import { setupListeners } from '@reduxjs/toolkit/query';
import { baseApi } from './api/baseApi.js';
import authReducer from './slices/authSlice.js';

// Import all API slices to trigger endpoint injection
import './api/authApi';
import './api/orderApi';
import './api/partyApi';
import './api/skuApi';
import './api/ppcApi';
import './api/fmsApi';
import './api/dispatchControlApi';
import './api/accessControlApi';
import './api/pricingApi';
import './api/quoteApi';
import './api/o2dFmsApi';
import './api/notificationApi';
import './api/procurementApi';
import './api/orderIntakeApi';

export const store = configureStore({
  reducer: {
    [baseApi.reducerPath]: baseApi.reducer,
    auth: authReducer,
  },
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({
      // PDF previews (PO, voucher…) come back as a Blob, which RTK Query keeps as
      // the request's data. That is intended — accept Blobs so the dev-only check
      // stops printing "A non-serializable value was detected" on every action.
      serializableCheck: {
        isSerializable: (value) => isPlain(value) || (typeof Blob !== 'undefined' && value instanceof Blob),
      },
    }).concat(baseApi.middleware),
});

// Wire window focus / reconnect so live views (My Tasks, the task page, trackers)
// refetch when a user returns to the tab — plan/checklist/assignment edits then
// show up for the doer without waiting for the next poll.
//
// Same as RTK's default listeners, with one difference: a SHORT trip away
// (a quick tab / window switch, clicking DevTools and back) no longer re-runs
// every API on the page. Coming back after REFETCH_AFTER_AWAY_MS or more still
// refetches everything, exactly as before. Reconnect (online) is unchanged, and
// "focused" (which pauses `skipPollingIfUnfocused` polls) still only goes false
// while the tab is hidden — just REFETCH_AFTER_AWAY_MS later than before.
export const REFETCH_AFTER_AWAY_MS = 30_000;
setupListeners(store.dispatch, (dispatch, { onFocus, onFocusLost, onOnline, onOffline }) => {
  if (typeof window === 'undefined' || !window.addEventListener) return () => {};
  let awayAt = null;      // when the user left the tab / window
  let lostTimer = null;   // marks the tab unfocused once it has been hidden long enough
  let lost = false;       // onFocusLost dispatched → onFocus must follow on return
  const leave = () => { if (awayAt === null) awayAt = Date.now(); };
  const hide = () => {
    leave();
    if (!lostTimer && !lost) {
      lostTimer = setTimeout(() => { lostTimer = null; lost = true; dispatch(onFocusLost()); }, REFETCH_AFTER_AWAY_MS);
    }
  };
  const back = () => {
    const awayFor = awayAt === null ? 0 : Date.now() - awayAt;
    awayAt = null;
    if (lostTimer) { clearTimeout(lostTimer); lostTimer = null; }
    if (lost) { lost = false; dispatch(onFocus()); return; }
    if (awayFor >= REFETCH_AFTER_AWAY_MS) dispatch(onFocus());
  };
  const handlers = {
    focus: back,
    blur: leave,
    visibilitychange: () => (window.document.visibilityState === 'visible' ? back() : hide()),
    online: () => dispatch(onOnline()),
    offline: () => dispatch(onOffline()),
  };
  Object.entries(handlers).forEach(([e, h]) => window.addEventListener(e, h, false));
  return () => {
    if (lostTimer) clearTimeout(lostTimer);
    Object.entries(handlers).forEach(([e, h]) => window.removeEventListener(e, h));
  };
});

import { useCallback, useEffect, useRef, useState } from 'react';
import { useResolveSigningLocationMutation } from '../../../../store/api/procurementApi';
import { getCurrentDeviceLocation, LOCATION_ERROR } from './getCurrentDeviceLocation';

/** The signing location's detection stages. */
export const LOCATION_STATE = Object.freeze({ IDLE: 'idle', DETECTING: 'detecting', READY: 'ready', ERROR: 'error' });

export const SERVICE_ERROR = Object.freeze({ GEOCODE_FAILED: 'GEOCODE_FAILED', CITY_UNRESOLVED: 'CITY_UNRESOLVED', UNKNOWN: 'UNKNOWN' });

// The server's token lives 15 minutes; refresh a little before.
const MAX_AGE_MS = 12 * 60 * 1000;

/**
 * The place a document is being signed from.
 *
 *   scope  — the signing event this reading is for (`GRN:<id>`, `PO:<id>`, `PO:new`); the server only accepts the
 *            token for that same scope, and a changed scope re-detects.
 *   active — true only while the signer is in the signing step (dialog open / on the
 *            confirm step). Becoming active detects a FRESH position and resolves it
 *            to a city on the server; becoming inactive discards it. Nothing is read
 *            on page load, nothing is watched, nothing is stored in the browser.
 *
 * Returns `payload` — what to merge into the sign / approve request:
 *   { locationToken }     the city was detected (the server re-validates the token)
 *   { locationSkipped }   the signer chose to continue without one
 *   null                  not decided yet
 * and `canConfirm` — false while detecting or while a failure is unanswered.
 */
const useSigningLocation = (active, scope = '') => {
  const [resolveLocation, { reset }] = useResolveSigningLocationMutation();
  const [state, setState] = useState({ stage: LOCATION_STATE.IDLE });
  const [skip, setSkip] = useState(false);
  const seq = useRef(0);
  // The mutation's trigger / reset are not guaranteed referentially stable; hold them in a ref so `run`
  // (and therefore the effect that starts it) only changes when it should — a changing `run` would
  // keep superseding its own in-flight request.
  const api = useRef({});
  useEffect(() => { api.current = { resolveLocation, reset, scope }; }); // declared before the effect that starts a run

  // The asynchronous part: a fresh position → city. A newer run (or going inactive) supersedes it.
  const run = useCallback(async (id) => {
    try {
      const position = await getCurrentDeviceLocation();
      const res = await api.current.resolveLocation({ ...position, scope: api.current.scope }).unwrap();
      if (id !== seq.current) return;
      setState({ stage: LOCATION_STATE.READY, place: res.data, at: Date.now() });
    } catch (err) {
      if (id !== seq.current) return;
      const code = err?.code
        || (err?.status === 502 ? SERVICE_ERROR.GEOCODE_FAILED : err?.status === 422 ? SERVICE_ERROR.CITY_UNRESOLVED : SERVICE_ERROR.UNKNOWN);
      setState({ stage: LOCATION_STATE.ERROR, code, message: err?.data?.message || '', status: err?.status });
    } finally {
      api.current.reset(); // do not keep the coordinates in the request cache
    }
  }, []);

  /** Detect again (Refresh / Retry). */
  const detect = useCallback(() => {
    seq.current += 1;
    setSkip(false);
    setState({ stage: LOCATION_STATE.DETECTING });
    run(seq.current);
  }, [run]);

  // Opening / closing the signing step resets the state while rendering (no effect-driven setState);
  // the effect below only starts the request.
  // A different document (scope) is a different signing event: nothing carries over to it.
  const key = active ? `on:${scope}` : 'off';
  const [wasKey, setWasKey] = useState('off');
  if (key !== wasKey) {
    setWasKey(key);
    setSkip(false);
    setState({ stage: active ? LOCATION_STATE.DETECTING : LOCATION_STATE.IDLE });
  }
  useEffect(() => {
    seq.current += 1; // supersedes anything still in flight
    if (active) run(seq.current);
  }, [key, active, run]); // `key` already encodes active + scope; they are listed so a change in either restarts the reading

  const ready = state.stage === LOCATION_STATE.READY;
  const payload = ready ? { locationToken: state.place.token } : skip ? { locationSkipped: true } : null;
  /** True when the detected location is too old to submit — refresh instead. */
  const stale = () => ready && Date.now() - state.at > MAX_AGE_MS;

  return {
    ...state,
    skip,
    setSkip,
    refresh: detect,
    payload,
    stale,
    detecting: state.stage === LOCATION_STATE.DETECTING,
    canConfirm: !active || ready || skip,
    lowAccuracy: ready && Boolean(state.place.lowAccuracy),
  };
};

export { LOCATION_ERROR };
export default useSigningLocation;

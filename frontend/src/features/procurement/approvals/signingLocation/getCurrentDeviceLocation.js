/**
 * One fresh position fix from the browser — only ever called from the signing flow
 * (never on page load, never for opening / downloading a PDF), never watched, never
 * cached: `maximumAge: 0` forbids a remembered position and nothing is kept here.
 *
 * Rejects with an Error whose `code` is one of LOCATION_ERROR.
 */
export const LOCATION_ERROR = Object.freeze({
  DENIED: 'DENIED',
  UNAVAILABLE: 'UNAVAILABLE',
  TIMEOUT: 'TIMEOUT',
  UNSUPPORTED: 'UNSUPPORTED',
  INSECURE: 'INSECURE',
});

export const GEOLOCATION_OPTIONS = Object.freeze({ enableHighAccuracy: true, timeout: 10000, maximumAge: 0 });

const fail = (code, message) => Object.assign(new Error(message), { code });

export const getCurrentDeviceLocation = (geo = typeof navigator !== 'undefined' ? navigator.geolocation : undefined) => new Promise((resolve, reject) => {
  // Geolocation only works in a secure context (HTTPS or localhost).
  if (typeof window !== 'undefined' && window.isSecureContext === false) {
    reject(fail(LOCATION_ERROR.INSECURE, 'Location needs a secure (HTTPS) connection'));
    return;
  }
  if (!geo?.getCurrentPosition) {
    reject(fail(LOCATION_ERROR.UNSUPPORTED, 'This browser cannot share its location'));
    return;
  }
  geo.getCurrentPosition(
    (pos) => resolve({
      latitude: pos.coords.latitude,
      longitude: pos.coords.longitude,
      accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : null,
    }),
    (err) => {
      // GeolocationPositionError: 1 permission denied · 2 position unavailable · 3 timeout.
      if (err?.code === 1) reject(fail(LOCATION_ERROR.DENIED, 'Location permission denied'));
      else if (err?.code === 3) reject(fail(LOCATION_ERROR.TIMEOUT, 'Location request timed out'));
      else reject(fail(LOCATION_ERROR.UNAVAILABLE, 'Location unavailable'));
    },
    GEOLOCATION_OPTIONS,
  );
});

import { useEffect, useState } from 'react';

/** Shared helpers for the signature / stamp previews (SignatureStampPreview.jsx). */

const API_BASE = (import.meta.env.VITE_API_URL || 'http://localhost:5000/api/v1').replace(/\/+$/, '');
export const STAMP_COLOR = '#6D28D9';

/**
 * A role-checked image (default signature / stamp, or a recorded version),
 * fetched with the session token and shown from an object URL — these images
 * have no public URL. `path` is relative to the API base; `cacheKey` (the
 * image hash) refetches when the image changes.
 */
export const useProtectedImage = (path, cacheKey) => {
  const [state, setState] = useState({ key: '', url: '', failed: false });
  useEffect(() => {
    if (!path || !cacheKey) return undefined;
    let objectUrl = '';
    let cancelled = false;
    fetch(`${API_BASE}${path}`, { headers: { Authorization: `Bearer ${localStorage.getItem('token') || ''}` }, cache: 'no-store' })
      .then((res) => { if (!res.ok) throw new Error(String(res.status)); return res.blob(); })
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setState({ key: cacheKey, url: objectUrl, failed: false });
      })
      .catch(() => { if (!cancelled) setState({ key: cacheKey, url: '', failed: true }); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [path, cacheKey]);
  return cacheKey && state.key === cacheKey ? state : { url: '', failed: false, loading: Boolean(path && cacheKey) };
};

/** Image URL of the current default ('signature' | 'stamp'). */
export const defaultAssetPath = (kind) => `/pricing/settings/pdf-assets/${kind}/image`;

export const fmtSlashDate = (d = new Date()) => {
  const x = new Date(d); const p = (n) => String(n).padStart(2, '0');
  return `${p(x.getDate())} / ${p(x.getMonth() + 1)} / ${x.getFullYear()}`;
};

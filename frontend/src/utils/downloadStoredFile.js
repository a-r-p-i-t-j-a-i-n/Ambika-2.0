import { resolveFileUrl } from './fileUrl';

/**
 * Saves a stored (uploaded) file under its own name. The file is fetched and handed to the browser as a
 * download; if the host will not allow that (another origin, a signed-link redirect) it is opened in a
 * new tab instead, so Download never leaves the user with nothing.
 */
export const downloadStoredFile = async (doc) => {
  const url = resolveFileUrl(doc.fileUrl);
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const blob = await res.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = doc.fileName || 'attachment';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } catch {
    window.open(url, '_blank', 'noopener');
  }
};

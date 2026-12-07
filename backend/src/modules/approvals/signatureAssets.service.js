import crypto from 'crypto';
import SignatureAssetVersion, { SIGNATURE_ASSET_KIND } from './signatureAsset.model.js';
import { AppError } from '../../utils/apiResponse.js';
import { logger } from '../../utils/logger.js';

/**
 * Versioned signature / stamp images (see signatureAsset.model.js).
 *
 * Nothing here decides WHO may sign or change an image — routes do that. This
 * file only turns an image into a permanent, content-addressed version row and
 * loads such a row back for a PDF or an audit view.
 */

/** lean() hands Buffers back as BSON Binary. */
export const asBuffer = (v) => {
  if (!v) return null;
  if (Buffer.isBuffer(v)) return v.length ? v : null;
  const b = v.buffer ? Buffer.from(v.buffer) : null;
  return b?.length ? b : null;
};

export const sha256Of = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Company Settings kind ('signature' | 'stamp') → version kind. */
export const versionKindOf = (settingsKind) => (settingsKind === 'stamp' ? SIGNATURE_ASSET_KIND.STAMP : SIGNATURE_ASSET_KIND.SIGNATURE);

export const signatureAssetsService = {
  /**
   * The permanent version row for this image, created on first sight. Idempotent
   * and race-safe: the (kind, sha256) unique index makes a concurrent second
   * insert fail, and that caller reads the winner's row instead.
   */
  async ensureVersion(kind, asset) {
    const data = asBuffer(asset?.data);
    if (!data) throw new AppError('Image data is missing', 400);
    const sha256 = asset.sha256 || sha256Of(data);
    const found = await SignatureAssetVersion.findOne({ kind, sha256 }).select('_id').lean();
    if (found) return { versionId: found._id, sha256 };
    try {
      const row = await SignatureAssetVersion.create({
        kind, sha256, data,
        mimeType: asset.mimeType || 'image/png',
        fileName: asset.fileName || '',
        sizeBytes: asset.sizeBytes || data.length,
        width: asset.width || 0,
        height: asset.height || 0,
        uploadedBy: asset.uploadedBy || null,
        uploadedByName: asset.uploadedByName || '',
        uploadedAt: asset.uploadedAt || new Date(),
      });
      return { versionId: row._id, sha256 };
    } catch (err) {
      if (err?.code !== 11000) throw err;
      const winner = await SignatureAssetVersion.findOne({ kind, sha256 }).select('_id').lean();
      return { versionId: winner._id, sha256 };
    }
  },

  /** The bytes + metadata of one version, or null (never throws for a missing id). */
  async load(versionId) {
    if (!versionId) return null;
    try {
      const row = await SignatureAssetVersion.findById(versionId).select('+data').lean();
      if (!row) return null;
      return { ...row, data: asBuffer(row.data) };
    } catch (err) {
      logger.error(`[signature-assets] could not load version ${versionId}: ${err.message}`);
      return null;
    }
  },

  /** For the audit image endpoint: bytes or 404. */
  async getImage(versionId) {
    const row = await this.load(versionId);
    if (!row?.data) throw new AppError('Signature / stamp image not found', 404);
    return { data: row.data, mimeType: row.mimeType || 'application/octet-stream' };
  },
};

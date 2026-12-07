import mongoose from 'mongoose';

const { Schema, model } = mongoose;

/**
 * Immutable copy of a signature / stamp image, one row per distinct image.
 *
 * The company's DEFAULT authorised signature and stamp live on the
 * CompanySettings singleton (pricing/company-pdf-assets.js) and can be replaced
 * at any time. Every image that ever becomes the default is also written here,
 * once (unique on kind + sha256), and never changed or deleted afterwards — so a
 * signed document can name the exact image it was signed with
 * (DocumentApproval.signatureAssetId / stampAssetId, PO approval.signatory) and
 * re-render or audit it later, even after the default has moved on.
 *
 * The bytes are `select: false` and are only ever served through authenticated,
 * role-checked endpoints — never through /uploads or the S3 proxy.
 */
export const SIGNATURE_ASSET_KIND = {
  SIGNATURE: 'SIGNATURE',
  STAMP:     'STAMP',
};

const signatureAssetVersionSchema = new Schema({
  kind:           { type: String, enum: Object.values(SIGNATURE_ASSET_KIND), required: true },
  sha256:         { type: String, required: true },
  data:           { type: Buffer, required: true, select: false },
  mimeType:       { type: String, enum: ['image/png', 'image/jpeg'], required: true },
  fileName:       { type: String, trim: true, default: '' },
  sizeBytes:      { type: Number, default: 0 },
  width:          { type: Number, default: 0 },
  height:         { type: Number, default: 0 },
  uploadedBy:     { type: Schema.Types.ObjectId, ref: 'User', default: null },
  uploadedByName: { type: String, trim: true, default: '' },
  uploadedAt:     { type: Date, default: null },
}, { timestamps: true });

signatureAssetVersionSchema.index({ kind: 1, sha256: 1 }, { unique: true });

const SignatureAssetVersion = model('SignatureAssetVersion', signatureAssetVersionSchema);
export default SignatureAssetVersion;

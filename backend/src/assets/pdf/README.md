# PDF brand assets (AGL PO / Bill Passing Voucher layout)

Used by `src/services/aglPdfTheme.js` — see the client's "Ms Ambika Global — PO & BPV Design Specification" v1.0.

| File | What it is |
|------|------------|
| `agl-logo.jpg` | AGL steel-plate mark (header logo, 240 px; corners are clipped in the PDF) |
| `agl-payment-stamp.png` | The OFFICIAL purple "THANK YOU · AUTHORIZED FOR PAYMENT" stamp (client-supplied artwork, 1254 px, TRANSPARENT background, 8-bit palette + alpha PNG, ~120 KB). Printed on payment documents only — Bill Passing Voucher, PI payment authorisation, advance payment advice — and the default there until a stamp is uploaded in Company Settings. |
| `agl-checked-stamp.png` | The OFFICIAL green "THANK YOU · CHECKED" stamp (same artwork family, 1254 px, transparent background, ~125 KB). Printed on JSL / Other POs, GRNs and other verification-only documents; Company Settings never overrides it. |
| `agl-stamp.png` | Superseded 420 px payment stamp — no longer loaded by any code (kept in place; documents signed with it reference their own stored copy in `SignatureAssetVersion`). |
| `fonts/*.ttf` | Nunito 900, Inter 300–700 (+ 500/600 italic), Barlow Condensed 600–900 — static instances from Google Fonts. |

The fonts are licensed under the SIL Open Font License 1.1 (https://openfontlicense.org), which allows bundling them with software:

- Inter — Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)
- Nunito — Copyright 2014 The Nunito Project Authors (https://github.com/googlefonts/nunito)
- Barlow — Copyright 2017 The Barlow Project Authors (https://github.com/jpt/barlow)

Which document prints which stamp is decided in one place: `src/modules/approvals/stampPolicy.js` (the sign dialog gets the same map from `GET /approvals/signature-profile`). Copies of both official PNGs sit in `frontend/src/assets/` (`agl-payment-stamp.png`, `agl-checked-stamp.png`) for the on-screen signing preview — keep them identical to these.

The supplied originals are kept outside the repo as backups: the client's WebP files and the opaque (#F7F7F7 background) PNG conversions. The shipped PNGs were made from them by colour-to-alpha against that background (the artwork is single-ink, so the ink colour and every edge are preserved; the white letters / ring gaps became see-through, as on a real ink stamp) and then re-encoded losslessly as palette + tRNS.

Replacing a stamp file is safe for existing documents: each signed document records the exact stamp version it was printed with (SignatureAssetVersion, keyed by the image's SHA-256), so a new file only affects documents approved afterwards.

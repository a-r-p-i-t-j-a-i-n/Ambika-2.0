# PDF brand assets (AGL PO / Bill Passing Voucher layout)

Used by `src/services/aglPdfTheme.js` — see the client's "Ms Ambika Global — PO & BPV Design Specification" v1.0.

| File | What it is |
|------|------------|
| `agl-logo.jpg` | AGL steel-plate mark (header logo, 240 px; corners are clipped in the PDF) |
| `agl-stamp.png` | AGL "THANK YOU · AUTHORIZED FOR PAYMENT" stamp — the default stamp on approved POs and MD-signed documents until a stamp is uploaded in Company Settings. Single ink colour + alpha, 420 px. A copy sits in `frontend/src/assets/agl-stamp.png` for the on-screen previews — keep the two identical. |
| `fonts/*.ttf` | Nunito 900, Inter 300–700 (+ 500/600 italic), Barlow Condensed 600–900 — static instances from Google Fonts. |

The fonts are licensed under the SIL Open Font License 1.1 (https://openfontlicense.org), which allows bundling them with software:

- Inter — Copyright 2016 The Inter Project Authors (https://github.com/rsms/inter)
- Nunito — Copyright 2014 The Nunito Project Authors (https://github.com/googlefonts/nunito)
- Barlow — Copyright 2017 The Barlow Project Authors (https://github.com/jpt/barlow)

Changing `agl-stamp.png` is safe for existing documents: each signed document records the exact stamp version it was printed with (SignatureAssetVersion, keyed by the image's SHA-256), so a new file only affects documents approved afterwards.

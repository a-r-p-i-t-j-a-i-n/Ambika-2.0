import dotenv from 'dotenv';
dotenv.config();

const env = {
  NODE_ENV:    process.env.NODE_ENV || 'development',
  PORT:        parseInt(process.env.PORT, 10) || 5000,
  MONGO_URI:   process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/dpes_agl',

  JWT_SECRET:     process.env.JWT_SECRET     || 'fallback-secret',
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN || '7d',

  // Shared with the Delegation Suite backend, which signs the short-lived
  // sign-in tickets that POST /auth/sso accepts. Optional: when it is empty,
  // single sign-on answers 503 and normal email/password login is unaffected.
  ERP_SSO_SECRET: process.env.ERP_SSO_SECRET || '',
  // The Delegation Suite backend's API base, e.g. https://<suite-server>/api/v1.
  // When set (with ERP_SSO_SECRET), O2D steps are sent there as Delegation
  // tasks (modules/o2d-fms/o2d-delegation.js). Empty = off.
  SUITE_API_URL: (process.env.SUITE_API_URL || '').trim().replace(/\/+$/, ''),

  COMPANY_NAME:    process.env.COMPANY_NAME    || 'M/s AMBIKA GLOBAL',
  COMPANY_CODE:    process.env.COMPANY_CODE    || 'AGL',
  COMPANY_ADDRESS: process.env.COMPANY_ADDRESS || '',
  COMPANY_PHONE:   process.env.COMPANY_PHONE   || '',
  COMPANY_EMAIL:   process.env.COMPANY_EMAIL   || '',

  SMTP_HOST: process.env.SMTP_HOST || '',
  SMTP_PORT: parseInt(process.env.SMTP_PORT, 10) || 587,
  SMTP_USER: process.env.SMTP_USER || '',
  SMTP_PASS: process.env.SMTP_PASS || '',
  // The visible "From". With relays like Brevo, SMTP_USER is only the login —
  // the From must be a verified sender, so default it to the company email.
  MAIL_FROM:  process.env.MAIL_FROM || process.env.COMPANY_EMAIL || process.env.SMTP_USER || '',
  // Brevo HTTP API key (starts with "xkeysib-"). When set, email is sent over
  // HTTPS (port 443) instead of SMTP — works even when ISPs block SMTP ports.
  BREVO_API_KEY: process.env.BREVO_API_KEY || '',

  // Reverse geocoding of the MD's signing location (common/geo/reverseGeocode.js).
  // Server-side only — the key never reaches the browser. provider: nominatim
  // (any Nominatim-compatible endpoint; the public openstreetmap.org instance is
  // for light use only — host your own or use a commercial one in production) or google.
  GEOCODER_PROVIDER:   (process.env.GEOCODER_PROVIDER || 'nominatim').trim().toLowerCase(),
  GEOCODER_URL:        (process.env.GEOCODER_URL || '').trim().replace(/\/+$/, ''),
  GEOCODER_API_KEY:    process.env.GEOCODER_API_KEY || '',
  // Nominatim's policy requires an identifying User-Agent (an app name, optionally + contact).
  GEOCODER_USER_AGENT: process.env.GEOCODER_USER_AGENT || 'AmbikaPurchaseFMS/2.0',
  GEOCODER_TIMEOUT_MS: parseInt(process.env.GEOCODER_TIMEOUT_MS, 10) || 6000,

  RATE_LIMIT_WINDOW_MS: parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10) || 900000,
  RATE_LIMIT_MAX:       parseInt(process.env.RATE_LIMIT_MAX, 10)       || 200,
};

export default env;

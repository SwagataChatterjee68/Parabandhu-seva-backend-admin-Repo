// Input normalization helpers (used by the validators).
const config = require('../config/env');

const normalizeEmail = (email) => String(email).trim().toLowerCase();

// Converts common phone formats to E.164, e.g. "+919876543210".
//   "98765 43210"     -> +919876543210 (default country code 91)
//   "09876543210"     -> +919876543210
//   "919876543210"    -> +919876543210
//   "+91-98765-43210" -> +919876543210
//   "(+91) 98765 43210" -> +919876543210
//   "0044 20 7946 0958" -> +442079460958
// Returns null if the result is not a plausible phone number.
const normalizePhone = (raw) => {
  const input = String(raw).trim();
  if (!/^\(?\+?[\d\s\-().]+$/.test(input)) return null;
  const hasPlus = /^\(?\+/.test(input); // "+91 ..." or "(+91) ..."
  const digits = input.replace(/\D/g, '');
  const cc = config.auth.defaultCountryCode;

  let e164;
  if (hasPlus) e164 = `+${digits}`;
  else if (digits.startsWith('00')) e164 = `+${digits.slice(2)}`;
  else if (digits.length === 10) e164 = `+${cc}${digits}`;
  else if (digits.length === 11 && digits.startsWith('0')) e164 = `+${cc}${digits.slice(1)}`;
  else if (digits.length === 12 && digits.startsWith(cc)) e164 = `+${digits}`;
  else return null;

  if (!/^\+[1-9]\d{7,14}$/.test(e164)) return null;
  // Indian mobile numbers: 10 digits starting with 6-9
  if (e164.startsWith('+91') && !/^\+91[6-9]\d{9}$/.test(e164)) return null;
  return e164;
};

module.exports = { normalizeEmail, normalizePhone };

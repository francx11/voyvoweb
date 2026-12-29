// Recognises a customer without keeping who they are: a phone or an address
// becomes a salted hash. It is what is left of an order once its personal data
// is deleted (orders-store.js) and what the list of blocked phones holds.
const crypto = require('crypto');
const { BLOCKED_PHONES_FILE } = require('../config');
const { readJSON, writeJSON } = require('../lib/json-store');

// "+34 600 12 34 56", "0034600123456" and "600123456" are the same customer.
function normalizePhone(raw) {
  const digits = String(raw || '')
    .replace(/\D/g, '')
    .replace(/^00/, '');
  return digits.length === 11 && digits.startsWith('34') ? digits.slice(2) : digits;
}

const normalizeAddress = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// Saved the first time it is needed: with another salt no key would match again.
function salt() {
  const db = readJSON(BLOCKED_PHONES_FILE, null) || {};
  if (db.salt) return db.salt;
  const made = crypto.randomBytes(16).toString('hex');
  writeJSON(BLOCKED_PHONES_FILE, { phones: [], ...db, salt: made });
  return made;
}

const keyOf = (text) => crypto.createHmac('sha256', salt()).update(text).digest('hex').slice(0, 32);
const phoneKey = (phone) => keyOf(normalizePhone(phone));
const addressKey = (address) => keyOf(`address:${normalizeAddress(address)}`);

module.exports = { addressKey, normalizeAddress, normalizePhone, phoneKey };

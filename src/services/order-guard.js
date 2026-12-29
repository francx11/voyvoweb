// Fake-order control for orders paid at the door. Nothing is charged up front,
// so a prank order costs the kitchen real food. The shop accepts every order by
// hand; this decides what it is told. Three outcomes:
//   - refused: the phone was reported as fake, or already has too many open orders
//   - reasons to call before accepting (first order, new address, large amount…)
//   - no reasons: a phone and address we have already delivered to
// It never tells the customer which signal fired: they only see "we'll call you".
const crypto = require('crypto');
const {
  BLOCKED_PHONES_FILE,
  ORDER_BLOCK_DAYS,
  ORDER_CONFIRM_NEW,
  ORDER_MAX_ACTIVE_PER_PHONE,
  ORDER_MAX_WAITING,
  ORDER_REVIEW_TOTAL,
} = require('../config');
const { readJSON, writeJSON } = require('../lib/json-store');

const DAY = 24 * 60 * 60 * 1000;
const OPEN_STATUSES = ['to_confirm', 'confirmed', 'preparing', 'ready', 'out_for_delivery'];

// "+34 600 12 34 56", "0034600123456" and "600123456" are the same customer.
function normalizePhone(raw) {
  const digits = String(raw || '')
    .replace(/\D/g, '')
    .replace(/^00/, '');
  return digits.length === 11 && digits.startsWith('34') ? digits.slice(2) : digits;
}

const isSpanish = (phone) => /^[6-9]\d{8}$/.test(phone);

// Foreign numbers need their prefix and always go through the call.
function isPlausiblePhone(raw) {
  const phone = normalizePhone(raw);
  if (/(\d)\1{6}/.test(phone)) return false; // 666666666, 600000000
  if (isSpanish(phone)) return true;
  return /^\s*(\+|00)/.test(String(raw)) && phone.length >= 10 && phone.length <= 15;
}

const normalizeAddress = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

// ── Blocked phones ─────────────────────────────────────────────────────────
// Only a salted hash and the last three digits are kept, and they expire.
function loadBlocked(now = Date.now()) {
  const db = readJSON(BLOCKED_PHONES_FILE, null) || {};
  const phones = Array.isArray(db.phones) ? db.phones : [];
  return {
    salt: db.salt || crypto.randomBytes(16).toString('hex'),
    phones: phones.filter((p) => now - Date.parse(p.at) < ORDER_BLOCK_DAYS * DAY),
  };
}

const phoneKey = (salt, phone) =>
  crypto.createHmac('sha256', salt).update(normalizePhone(phone)).digest('hex').slice(0, 32);

function isBlocked(phone) {
  const db = loadBlocked();
  const key = phoneKey(db.salt, phone);
  return db.phones.some((p) => p.key === key);
}

function blockPhone(phone, code) {
  const db = loadBlocked();
  const key = phoneKey(db.salt, phone);
  if (!db.phones.some((p) => p.key === key)) {
    db.phones.push({
      key,
      tail: normalizePhone(phone).slice(-3),
      code,
      at: new Date().toISOString(),
    });
  }
  writeJSON(BLOCKED_PHONES_FILE, db);
}

function unblockPhone(key) {
  const db = loadBlocked();
  const kept = db.phones.filter((p) => p.key !== key);
  if (kept.length === db.phones.length) return false;
  writeJSON(BLOCKED_PHONES_FILE, { ...db, phones: kept });
  return true;
}

const listBlocked = () => loadBlocked().phones.slice().reverse();

const sameItems = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ── Assessment ─────────────────────────────────────────────────────────────
// `history` is every stored order. Returns { refuse } or { reasons }.
function assess({ customer, fulfillment, items, total, looksAutomated }, history) {
  const phone = normalizePhone(customer.phone);
  if (isBlocked(phone)) return { refuse: 'blocked' };
  if (history.filter((o) => o.status === 'to_confirm').length >= ORDER_MAX_WAITING) {
    return { refuse: 'flood' };
  }

  const mine = history.filter((o) => normalizePhone(o.customer.phone) === phone);
  const open = mine.filter((o) => OPEN_STATUSES.includes(o.status));
  if (open.length >= ORDER_MAX_ACTIVE_PER_PHONE) return { refuse: 'too_many' };
  if (!ORDER_CONFIRM_NEW) return { reasons: [] };

  const reasons = [];
  const delivered = mine.filter((o) => o.status === 'delivered');
  if (!delivered.length) {
    reasons.push('Primer pedido con este teléfono');
  } else if (fulfillment.type === 'delivery') {
    // Knowing a neighbour's number is not enough to skip the call.
    const address = normalizeAddress(fulfillment.address);
    const known = delivered.some((o) => normalizeAddress(o.fulfillment.address) === address);
    if (!known) reasons.push('Dirección nueva para este teléfono');
  }
  // Same food again while the first is open: two tabs, or sent twice by hand.
  if (open.some((o) => sameItems(o.items, items))) reasons.push('Puede estar repetido');
  else if (open.length) reasons.push('Ya tiene otro pedido en marcha');
  if (total >= ORDER_REVIEW_TOTAL) reasons.push('Importe alto');
  if (!isSpanish(phone)) reasons.push('Teléfono extranjero');
  if (looksAutomated) reasons.push('Parece enviado por un programa');
  return { reasons };
}

module.exports = {
  assess,
  blockPhone,
  isPlausiblePhone,
  listBlocked,
  normalizePhone,
  unblockPhone,
};

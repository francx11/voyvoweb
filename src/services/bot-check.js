// Makes every order cost some computing. The page asks for a challenge and looks
// for a number whose SHA-256 starts with N zero bits: about a second for one
// person, expensive for a program sending thousands. No captcha, no cookies and
// no third party, so nothing about the customer leaves this server.
//
// It does not prove there is a person behind: it goes with the per-visitor cap,
// the cap of waiting orders and the shop accepting each order by hand.
const crypto = require('crypto');
const { ORDER_POW_BITS, ORDER_POW_TTL } = require('../config');

// Per process: after a restart old challenges fail and the page asks for another.
const secret = crypto.randomBytes(32);
const spent = new Map(); // challenge → when it expires

const sign = (payload) => crypto.createHmac('sha256', secret).update(payload).digest('base64url');
// Compared through another HMAC so both sides always have the same length.
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function issue() {
  const payload = `${Date.now() + ORDER_POW_TTL}.${crypto.randomBytes(12).toString('base64url')}`;
  return { challenge: `${payload}.${sign(payload)}`, bits: ORDER_POW_BITS };
}

function leadingZeroBits(hash) {
  let bits = 0;
  for (const byte of hash) {
    if (byte) return bits + Math.clz32(byte) - 24;
    bits += 8;
  }
  return bits;
}

// True for a solved challenge that is ours, in date and not used yet.
function isSolved(proof) {
  const { challenge, nonce } = proof || {};
  if (typeof challenge !== 'string' || challenge.length > 200) return false;
  if (!Number.isSafeInteger(nonce) || nonce < 0) return false;
  const [expires, random, signature, extra] = challenge.split('.');
  if (!signature || extra !== undefined) return false;
  if (!same(sign(signature), sign(sign(`${expires}.${random}`)))) return false;
  if (Number(expires) < Date.now() || spent.has(challenge)) return false;
  const hash = crypto.createHash('sha256').update(`${challenge}:${nonce}`).digest();
  return leadingZeroBits(hash) >= ORDER_POW_BITS;
}

// One challenge, one order. Called only once the order is going to be stored, so
// a customer who has to fix something does not lose the work done.
function spend({ challenge }) {
  const now = Date.now();
  for (const [key, expires] of spent) if (expires < now) spent.delete(key);
  spent.set(challenge, Number(challenge.split('.')[0]));
}

module.exports = { issue, isSolved, spend };

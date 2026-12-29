// What the page adds to an order: the key that makes it safe to repeat and the
// solved challenge (public/js/checkout.js does the same in the browser).
const crypto = require('node:crypto');

function solve({ challenge, bits }) {
  for (let nonce = 0; ; nonce++) {
    const hash = crypto.createHash('sha256').update(`${challenge}:${nonce}`).digest();
    if (hash.readUInt32BE(0) >>> (32 - bits) === 0) return { challenge, nonce };
  }
}

const getProof = async (base) => solve(await (await fetch(`${base}/api/orders/challenge`)).json());

// Body and headers for a POST /api/orders. `key` and `proof` can be set by hand.
async function orderRequest(base, body, { key = crypto.randomUUID(), proof } = {}) {
  return {
    headers: { 'Idempotency-Key': key },
    body: { ...body, proof: proof === undefined ? await getProof(base) : proof },
  };
}

module.exports = { getProof, orderRequest, solve };

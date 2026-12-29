// Counts requests per visitor in memory: `max` in each `windowMs`.
// Requires `trust proxy` in production so req.ip is the visitor, not the proxy.
const { isIPv6 } = require('node:net');

// A home connection owns a whole IPv6 /64: counting single addresses would let
// one visitor use a new one for every request.
function visitorKey(ip) {
  const addr = String(ip || '').replace(/^::ffff:(?=\d+\.)/i, '');
  if (!isIPv6(addr)) return addr;
  const [head, tail] = addr.split('%')[0].split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const gap = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  return [...left, ...Array(gap).fill('0'), ...right]
    .slice(0, 4)
    .map((part) => part.toLowerCase().replace(/^0+(?=.)/, ''))
    .join(':');
}

function createIpLimiter({ max, windowMs }) {
  const hits = new Map(); // visitor → { count, first }
  const current = (key) => {
    const rec = hits.get(key);
    if (rec && Date.now() - rec.first > windowMs) {
      hits.delete(key);
      return undefined;
    }
    return rec;
  };
  // No timer: Cloudflare does not allow one outside a request.
  let swept = Date.now();
  const sweep = () => {
    if (Date.now() - swept < windowMs) return;
    swept = Date.now();
    [...hits.keys()].forEach(current);
  };

  return {
    isLimited: (ip) => (current(visitorKey(ip))?.count || 0) >= max,
    register(ip) {
      sweep();
      const key = visitorKey(ip);
      const rec = current(key);
      if (rec) rec.count++;
      else hits.set(key, { count: 1, first: Date.now() });
    },
    _resetForTests: () => hits.clear(),
  };
}

module.exports = { createIpLimiter, visitorKey };

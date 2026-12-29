// What Express uses of body-parser here: reading JSON with a size limit. The real
// one brings a text converter that does not load on Cloudflare. The errors carry
// the same `type`, so middleware/error-handler.js answers the same.
const LIMIT = 64 * 1024;

const fail = (next, type, status) => next(Object.assign(new Error(type), { type, status }));

const json = () => (req, _res, next) => {
  req.body = req.body || {};
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return next();
  const chunks = [];
  let size = 0;
  let over = false;
  req.on('data', (chunk) => {
    size += chunk.length;
    if (size > LIMIT) over = true;
    else chunks.push(chunk);
  });
  req.on('error', next);
  req.on('end', () => {
    if (over) return fail(next, 'entity.too.large', 413);
    if (!size) return next();
    try {
      req.body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
      return fail(next, 'entity.parse.failed', 400);
    }
    // Like the real one in strict mode: only objects and lists.
    if (typeof req.body !== 'object' || !req.body) return fail(next, 'entity.parse.failed', 400);
    next();
  });
};
const unused = () => () => {
  throw new Error('No disponible en Cloudflare');
};

module.exports = { json, raw: unused, text: unused, urlencoded: unused };

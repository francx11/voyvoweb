const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { PROD, PUBLIC_DIR } = require('../config');

// The only inline scripts allowed are the ones written in our own pages (the
// theme switch in <head>): each goes by its hash, so injected code never runs.
function inlineScriptHashes(dir = PUBLIC_DIR, found = new Set()) {
  if (!fs.existsSync(dir)) return found;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'assets') inlineScriptHashes(full, found);
    } else if (entry.name.endsWith('.html')) {
      for (const [, code] of fs
        .readFileSync(full, 'utf-8')
        .matchAll(/<script>([\s\S]*?)<\/script>/g))
        found.add(`'sha256-${crypto.createHash('sha256').update(code).digest('base64')}'`);
    }
  }
  return found;
}

module.exports = function securityHeaders() {
  const csp = [
    "default-src 'self'",
    ["script-src 'self'", ...inlineScriptHashes()].join(' '),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    'frame-src https://www.google.com https://maps.google.com',
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self' mailto:",
    "frame-ancestors 'self'",
  ].join('; ');

  return (_req, res, next) => {
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (PROD) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    next();
  };
};

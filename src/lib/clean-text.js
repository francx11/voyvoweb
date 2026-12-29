// One line of text typed by a customer. Drops control and invisible characters
// (including the ones that reverse the reading direction): it ends up on the
// till's screen and on a paper ticket.
const cleanText = (raw, max) =>
  (typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ')
    .trim()
    .slice(0, max);

module.exports = { cleanText };

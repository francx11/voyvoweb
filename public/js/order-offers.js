/* Voy Volando — offers that apply themselves (ordering.json › offers).
   Used by the server to charge (src/services/order-pricing.js) and by the cart
   to show the same amount, so there is only one copy of the rules. The till
   applies the same offers with the same criteria: units in the order they were
   added, each one in a single offer. All amounts in integer cents. */
/* global module */
(function (root) {
  'use strict';

  // lines: [{ tierId, sizeId, qty, unitCents, halfCents }]
  // offers: [{ id, label, sizeId, tiers, count, max, coversHalf, cents }]
  function offerDiscounts(lines, offers) {
    var left = lines.map(function (l) { return l.qty; });
    var result = [];

    // The next units that complete the offer, as line indexes, or null.
    function pick(offer) {
      var chosen = [];
      var perTier = {};
      lines.forEach(function (l, i) {
        if (l.sizeId !== offer.sizeId || offer.tiers.indexOf(l.tierId) === -1) return;
        var max = (offer.max || {})[l.tierId];
        for (var n = 0; n < left[i] && chosen.length < offer.count; n++) {
          if (max != null && (perTier[l.tierId] || 0) >= max) return;
          perTier[l.tierId] = (perTier[l.tierId] || 0) + 1;
          chosen.push(i);
        }
      });
      return chosen.length === offer.count ? chosen : null;
    }

    (offers || []).forEach(function (offer) {
      var saved = 0;
      for (var chosen = pick(offer); chosen; chosen = pick(offer)) {
        var value = chosen.reduce(function (sum, i) {
          return sum + lines[i].unitCents + (offer.coversHalf ? lines[i].halfCents : 0);
        }, 0);
        if (value <= offer.cents) break;
        saved += value - offer.cents;
        chosen.forEach(function (i) { left[i] -= 1; });
      }
      if (saved) result.push({ id: offer.id, label: offer.label, cents: saved });
    });
    return result;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { offerDiscounts: offerDiscounts };
  else (root.VV = root.VV || {}).offerDiscounts = offerDiscounts;
})(this);

/* Voy Volando — offers that apply themselves (ordering.json › offers).
   Used by the server to charge (src/services/order-pricing.js) and by the cart
   to show the same amount, so there is only one copy of the rules. The till
   applies the same offers with the same criteria: units in the order they were
   added, each one in a single offer. All amounts in integer cents. */
/* global module */
(function (root) {
  'use strict';

  // lines: [{ itemId, tierId, sizeId, qty, unitCents, halfCents }]
  // offers, of two kinds:
  //   pizzas at a price   { id, label, cents, sizeId, tiers, count, max, coversHalf }
  //   a dish with a pizza { id, label, cents, itemId, withSize }: one per pizza of
  //                       that size, even if the pizza is already in another offer
  // They are for pickup only, unless they say `delivery: true`.
  function offerDiscounts(lines, offers, fulfillmentType) {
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

    function savedWithPizza(offer) {
      var times = lines.reduce(function (n, l) {
        return n + (l.tierId && l.sizeId === offer.withSize ? l.qty : 0);
      }, 0);
      return lines.reduce(function (saved, l, i) {
        if (l.itemId !== offer.itemId || l.unitCents <= offer.cents) return saved;
        var n = Math.min(times, left[i]);
        times -= n;
        left[i] -= n;
        return saved + n * (l.unitCents - offer.cents);
      }, 0);
    }

    function savedAtPrice(offer) {
      var saved = 0;
      for (var chosen = pick(offer); chosen; chosen = pick(offer)) {
        var value = chosen.reduce(function (sum, i) {
          return sum + lines[i].unitCents + (offer.coversHalf ? lines[i].halfCents : 0);
        }, 0);
        if (value <= offer.cents) break;
        saved += value - offer.cents;
        chosen.forEach(function (i) { left[i] -= 1; });
      }
      return saved;
    }

    (offers || []).forEach(function (offer) {
      if (fulfillmentType !== 'pickup' && !offer.delivery) return;
      var saved = offer.itemId ? savedWithPizza(offer) : savedAtPrice(offer);
      if (saved) result.push({ id: offer.id, label: offer.label, cents: saved });
    });
    return result;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { offerDiscounts: offerDiscounts };
  else (root.VV = root.VV || {}).offerDiscounts = offerDiscounts;
})(this);

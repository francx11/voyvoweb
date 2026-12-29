// Offers that apply themselves to an order. The rules are in ordering.json ›
// offers. The name and the price are those of the offer's card in menu.json, so
// each one is written down only once; an offer without a card brings its own
// `label` and `price`, and lasts while its dish is on the menu. `active: false`
// stops an offer without forgetting it.
const { offerDiscounts } = require('../../public/js/order-offers');

function resolveOffers(offers, menu) {
  const byId = new Map(menu.map((p) => [p.id, p]));
  return (offers || []).flatMap((o) => {
    if (o.active === false) return [];
    const card = byId.get(o.itemId || o.id);
    if (!card || card.active === false || card.price == null) return [];
    const label = o.label || card.name.replace(/ a recoger$/, '');
    return [{ ...o, label, cents: Math.round((o.price ?? card.price) * 100) }];
  });
}

module.exports = { resolveOffers, offerDiscounts };

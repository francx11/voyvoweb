// Offers that apply themselves to an order for pickup. The rules are in
// ordering.json › offers; the name and the price are those of the offer's card
// in menu.json, so each one is written down only once.
const { offerDiscounts } = require('../../public/js/order-offers');

function resolveOffers(offers, menu) {
  const byId = new Map(menu.map((p) => [p.id, p]));
  return (offers || []).flatMap((o) => {
    const card = byId.get(o.id);
    if (!card || card.active === false || card.price == null) return [];
    const label = card.name.replace(/ a recoger$/, '');
    return [{ ...o, label, cents: Math.round(card.price * 100) }];
  });
}

module.exports = { resolveOffers, offerDiscounts };

// Option groups as the customer sees them. An option whose id is the id of a
// dish follows that dish: it takes its name and disappears when the dish is off
// the menu. With `itemPrice` it also costs what the dish costs, so the price is
// written only once, in menu.json. `priceFrom` does the same for an extra that is
// on the menu under another name: 'extra-doble-de-masa', or with the size it
// takes the price of, 'extra-mitad-y-mitad:clasica'.
function priceFrom(dishes, ref) {
  const [id, size] = String(ref).split(':');
  const dish = dishes.get(id);
  if (!dish || !size) return dish?.price;
  return dish.pricing?.sizes?.find((s) => s.id === size)?.price;
}

function resolveGroups(groups, menu) {
  const dishes = new Map(menu.map((p) => [p.id, p]));
  const out = {};
  for (const [gid, group] of Object.entries(groups || {})) {
    const options = (group.options || []).flatMap((o) => {
      const dish = dishes.get(o.id);
      if (!dish)
        return [o.priceFrom ? { ...o, price: priceFrom(dishes, o.priceFrom) ?? o.price } : o];
      if (dish.active === false || (group.itemPrice && dish.price == null)) return [];
      return [{ ...o, label: dish.name, price: group.itemPrice ? dish.price : o.price }];
    });
    out[gid] = { ...group, options };
  }
  return out;
}

module.exports = { resolveGroups };

// Option groups as the customer sees them. An option whose id is the id of a
// dish follows that dish: it takes its name and disappears when the dish is off
// the menu. With `itemPrice` it also costs what the dish costs, so the price is
// written only once, in menu.json.
function resolveGroups(groups, menu) {
  const dishes = new Map(menu.map((p) => [p.id, p]));
  const out = {};
  for (const [gid, group] of Object.entries(groups || {})) {
    const options = (group.options || []).flatMap((o) => {
      const dish = dishes.get(o.id);
      if (!dish) return [o];
      if (dish.active === false || (group.itemPrice && dish.price == null)) return [];
      return [{ ...o, label: dish.name, price: group.itemPrice ? dish.price : o.price }];
    });
    out[gid] = { ...group, options };
  }
  return out;
}

module.exports = { resolveGroups };

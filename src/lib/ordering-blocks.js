// Legal pages say different things with and without online orders. Both texts
// live in the same file, between comments:
//   <!-- pedidos:si --> … <!-- /pedidos:si -->   only with online orders
//   <!-- pedidos:no --> … <!-- /pedidos:no -->   only without them
// and only the one that is true gets published, here and in the static build.
const BLOCK = /[ \t]*<!-- pedidos:(si|no) -->\r?\n?([\s\S]*?)[ \t]*<!-- \/pedidos:\1 -->\r?\n?/g;

const applyOrderingBlocks = (html, ordering) =>
  html.replace(BLOCK, (_all, when, text) => ((when === 'si') === Boolean(ordering) ? text : ''));

module.exports = { applyOrderingBlocks };

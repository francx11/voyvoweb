// The backend of src/lib/json-store.js inside a Durable Object. Its storage is
// synchronous and only one object exists, so the rule of the file store holds: a
// read-modify-write is never interrupted and no two orders get the same number.
const ORDERS = 'orders.json';
const META = 'orders:meta';
const ORDER = 'order:';

// `kv`: ctx.storage.kv. `published`: what comes from the website and is only read.
export function createStore(kv, published) {
  const texts = new Map(); // file → JSON text
  let saved = new Map(); // order id → JSON text

  function loadOrders() {
    saved = new Map([...kv.list({ prefix: ORDER })].map(([k, v]) => [k.slice(ORDER.length), v]));
    const orders = [...saved.values()].map((text) => JSON.parse(text));
    orders.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const meta = JSON.parse(kv.get(META) || '{"seq":0,"history":[]}');
    return JSON.stringify({ ...meta, orders });
  }

  // One row per order: a value has a size limit, and rewriting the whole night
  // for each change would be a waste.
  function writeOrders({ orders, ...meta }) {
    const next = new Map(orders.map((o) => [o.id, JSON.stringify(o)]));
    for (const id of saved.keys()) if (!next.has(id)) kv.delete(ORDER + id);
    for (const [id, text] of next) if (saved.get(id) !== text) kv.put(ORDER + id, text);
    const text = JSON.stringify(meta);
    if (kv.get(META) !== text) kv.put(META, text);
    saved = next;
  }

  return {
    read(file) {
      if (file in published) return structuredClone(published[file]);
      if (!texts.has(file)) texts.set(file, file === ORDERS ? loadOrders() : kv.get(file));
      const text = texts.get(file);
      return text === undefined ? undefined : JSON.parse(text);
    },
    write(file, data) {
      if (file in published) throw new Error(`${file} se cambia en la web, no aquí`);
      const text = JSON.stringify(data);
      if (file === ORDERS) {
        if (!texts.has(ORDERS)) loadOrders();
        writeOrders(data);
      } else kv.put(file, text);
      texts.set(file, text);
    },
  };
}

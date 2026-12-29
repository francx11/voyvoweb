// Imported first by build-static.mjs: src/config reads this flag when it loads,
// and any other import may load it. Orders are on only when there is a server to
// take them (ORDERS_API), whatever .env says.
process.env.ORDERING_ENABLED = process.env.ORDERS_API ? 'true' : 'false';

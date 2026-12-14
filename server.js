// Poolsight API proxy: keeps the CoinGecko key on the server, never in the browser.
require('dotenv').config();
const express = require('express');
const cors = require('cors');

const KEY = process.env.COINGECKO_API_KEY;
const BASE = process.env.COINGECKO_BASE || 'https://pro-api.coingecko.com/api/v3';
const RPC = process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
const PORT = process.env.PORT || 3000;
const ORIGIN = process.env.ALLOWED_ORIGIN || '*';
const HEADER = BASE.includes('pro-api') ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key';

if (!KEY) { console.error('Missing COINGECKO_API_KEY in .env'); process.exit(1); }

const app = express();
app.use(cors({ origin: ORIGIN }));
app.use(express.json());
// Serve the website from ./public so the page and the API share one address.
app.use(express.static(require('path').join(__dirname, 'public')));

// Small in-memory cache so repeated page loads do not burn your rate limit.
const cache = new Map();
async function cg(path, params = {}, ttlMs = 30000) {
  const url = new URL(BASE + path);
  Object.entries(params).forEach(([k, v]) => v != null && url.searchParams.set(k, v));
  const hit = cache.get(url.href);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  const res = await fetch(url, { headers: { accept: 'application/json', [HEADER]: KEY } });
  if (!res.ok) {
    const err = new Error('CoinGecko ' + res.status);
    err.status = res.status;
    throw err;
  }
  const v = await res.json();
  cache.set(url.href, { t: Date.now(), v });
  return v;
}

const wrap = (fn) => (req, res) => fn(req, res).catch((e) => res.status(e.status || 500).json({ error: e.message }));

// Turn a raw GeckoTerminal pool object into the row the website table shows.
function shapePool(p, included = []) {
  const a = p.attributes;
  const dex = included.find((i) => i.type === 'dex' && i.id === p.relationships?.dex?.data?.id);
  return {
    id: p.id,
    address: a.address,
    pair: a.name,
    network: p.id.split('_')[0],
    dex: dex?.attributes?.name || null,
    liquidityUsd: Number(a.reserve_in_usd),
    volume24hUsd: Number(a.volume_usd?.h24),
    change24h: Number(a.price_change_percentage?.h24),
    change1h: Number(a.price_change_percentage?.h1),
    priceUsd: Number(a.base_token_price_usd),
    createdAt: a.pool_created_at,
    baseTokenAddress: (p.relationships?.base_token?.data?.id || '').split('_').slice(1).join('_')
  };
}

// Price history for the chart (closing prices, oldest first)
const TF = { '1H': ['minute', 5, 12], '24H': ['minute', 15, 96], '7D': ['hour', 4, 42], '30D': ['day', 1, 30] };
app.get('/api/chart/:network/:pool', wrap(async (req, res) => {
  const [unit, aggregate, limit] = TF[req.query.tf] || TF['24H'];
  const j = await cg(`/onchain/networks/${req.params.network}/pools/${req.params.pool}/ohlcv/${unit}`, { aggregate, limit }, 60000);
  const list = j.data.attributes.ohlcv_list || [];
  res.json(list.slice().reverse().map((r) => ({ t: r[0], c: r[4] })));
}));

// Trending Pools tool
app.get('/api/pools/trending', wrap(async (req, res) => {
  const net = req.query.network;
  const path = net ? `/onchain/networks/${net}/trending_pools` : '/onchain/networks/trending_pools';
  const j = await cg(path, { include: 'dex', page: req.query.page || 1 });
  res.json(j.data.map((p) => shapePool(p, j.included)));
}));

// New Pools tool
app.get('/api/pools/new', wrap(async (req, res) => {
  const net = req.query.network;
  const path = net ? `/onchain/networks/${net}/new_pools` : '/onchain/networks/new_pools';
  const j = await cg(path, { include: 'dex', page: req.query.page || 1 });
  res.json(j.data.map((p) => shapePool(p, j.included)));
}));

// Token Price tool (several addresses, comma separated)
app.get('/api/price/:network/:addresses', wrap(async (req, res) => {
  const { network, addresses } = req.params;
  const j = await cg(`/onchain/simple/networks/${network}/token_price/${addresses}`, {
    include_market_cap: true, include_24hr_vol: true, include_24hr_price_change: true
  }, 15000);
  res.json(j.data.attributes);
}));

// Token Info tool: market data plus metadata and safety fields in one response
app.get('/api/token/:network/:address', wrap(async (req, res) => {
  const { network, address } = req.params;
  const [t, info] = await Promise.all([
    cg(`/onchain/networks/${network}/tokens/${address}`),
    cg(`/onchain/networks/${network}/tokens/${address}/info`)
  ]);
  const a = t.data.attributes, i = info.data.attributes;
  res.json({
    name: a.name, symbol: a.symbol, address: a.address,
    priceUsd: Number(a.price_usd), fdvUsd: Number(a.fdv_usd), marketCapUsd: Number(a.market_cap_usd),
    volume24hUsd: Number(a.volume_usd?.h24), liquidityUsd: Number(a.total_reserve_in_usd),
    holders: i.holders?.count ?? null, websites: i.websites, gtScore: i.gt_score ?? null,
    honeypot: i.is_honeypot ?? null, mintAuthority: i.mint_authority ?? null, freezeAuthority: i.freeze_authority ?? null
  });
}));

// Search box
app.get('/api/search', wrap(async (req, res) => {
  const j = await cg('/onchain/search/pools', { query: req.query.q, network: req.query.network });
  res.json(j.data.map((p) => shapePool(p)));
}));

// Wallet Scanner tool (Solana): CoinGecko has no wallet endpoint, so read balances from a Solana RPC node.
app.get('/api/wallet/:address', wrap(async (req, res) => {
  const rpc = await fetch(RPC, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0', id: 1, method: 'getTokenAccountsByOwner',
      params: [req.params.address, { programId: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' }, { encoding: 'jsonParsed' }]
    })
  }).then((r) => r.json());
  const holdings = (rpc.result?.value || [])
    .map((v) => v.account.data.parsed.info)
    .filter((i) => Number(i.tokenAmount.uiAmount) > 0)
    .map((i) => ({ mint: i.mint, amount: i.tokenAmount.uiAmount }));
  // Price up to 30 mints in one call (the on-chain price endpoint accepts comma-separated addresses).
  const top = holdings.slice(0, 30);
  let prices = {};
  if (top.length) {
    const p = await cg(`/onchain/simple/networks/solana/token_price/${top.map((h) => h.mint).join(',')}`, {}, 15000);
    prices = p.data.attributes.token_prices || {};
  }
  const rows = top.map((h) => ({ ...h, usd: h.amount * Number(prices[h.mint] || 0) })).sort((a, b) => b.usd - a.usd);
  res.json({ address: req.params.address, tokens: rows.length, netWorthUsd: rows.reduce((s, r) => s + r.usd, 0), holdings: rows });
}));

// Price Alerts tool: stored in memory here; swap the Map for a database before production.
const alerts = new Map();
let nextId = 1;
app.post('/api/alerts', wrap(async (req, res) => {
  const { network = 'solana', address, direction, target, webhook } = req.body;
  if (!address || !['above', 'below'].includes(direction) || !(target > 0)) return res.status(400).json({ error: 'address, direction (above|below) and target are required' });
  const id = String(nextId++);
  alerts.set(id, { id, network, address, direction, target: Number(target), webhook, fired: false });
  res.status(201).json(alerts.get(id));
}));
app.get('/api/alerts', (req, res) => res.json([...alerts.values()]));
app.delete('/api/alerts/:id', (req, res) => { alerts.delete(req.params.id); res.status(204).end(); });

setInterval(async () => {
  for (const a of alerts.values()) {
    if (a.fired) continue;
    try {
      const j = await cg(`/onchain/simple/networks/${a.network}/token_price/${a.address}`, {}, 0);
      const price = Number(j.data.attributes.token_prices[a.address]);
      const hit = a.direction === 'above' ? price >= a.target : price <= a.target;
      if (hit) {
        a.fired = true;
        console.log(`ALERT ${a.id}: ${a.address} is ${price} (${a.direction} ${a.target})`);
        if (a.webhook) fetch(a.webhook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ alert: a, price }) }).catch(() => {});
      }
    } catch (e) { console.error('alert check failed', e.message); }
  }
}, 60000);

app.listen(PORT, () => console.log(`Poolsight API on :${PORT}`));

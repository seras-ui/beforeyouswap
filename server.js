// BeforeYouSwap — pre-swap safety check for Solana tokens.
// Zero dependencies: Node built-in http + fetch only. Run: node server.js
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 8791;
const CG_KEY = process.env.COINGECKO_API_KEY || '';
const CG_BASE = (process.env.COINGECKO_API_BASE || 'https://api.coingecko.com').replace(/\/+$/, '');
const CG_KEY_HEADER = process.env.COINGECKO_KEY_HEADER || 'x-cg-pro-api-key';
const SOLANA_RPC = 'https://api.mainnet-beta.solana.com';
const PUBLIC_DIR = path.join(__dirname, 'public');

const CACHE = new Map(); // address -> { at, payload }
const CACHE_MS = 60 * 1000;

const BASE58_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function isValidAddress(addr) {
  return typeof addr === 'string' && BASE58_RE.test(addr);
}

async function fetchJson(url, options = {}, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    if (res.status === 429) {
      const err = new Error('rate limited');
      err.code = 429;
      throw err;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

// --- Solana RPC: mint account info (mint/freeze authority, supply, decimals) ---
async function fetchMintInfo(address) {
  const body = {
    jsonrpc: '2.0',
    id: 1,
    method: 'getAccountInfo',
    params: [address, { encoding: 'jsonParsed' }],
  };
  const data = await fetchJson(SOLANA_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const value = data && data.result && data.result.value;
  if (!value) {
    const err = new Error('account not found on Solana');
    err.notFound = true;
    throw err;
  }
  const parsed = value.data && value.data.parsed;
  if (!parsed || parsed.type !== 'mint' || !parsed.info) {
    const err = new Error('account is not a token mint');
    err.notMint = true;
    throw err;
  }
  return parsed.info; // { mintAuthority, freezeAuthority, supply, decimals, isInitialized }
}

// --- CoinGecko public price (no key needed) ---
async function fetchPublicPrice(address) {
  const url =
    'https://api.coingecko.com/api/v3/simple/token_price/solana' +
    `?contract_addresses=${encodeURIComponent(address)}&vs_currencies=usd&include_24hr_change=true`;
  const data = await fetchJson(url);
  const entry = data && data[address];
  if (!entry) return null;
  return {
    usd: typeof entry.usd === 'number' ? entry.usd : null,
    change24h: typeof entry.usd_24h_change === 'number' ? entry.usd_24h_change : null,
  };
}

// --- CoinGecko onchain (key required) ---
function cgHeaders() {
  return CG_KEY ? { [CG_KEY_HEADER]: CG_KEY, accept: 'application/json' } : { accept: 'application/json' };
}

async function fetchOnchainToken(address) {
  const url = `${CG_BASE}/onchain/networks/solana/tokens/${encodeURIComponent(address)}`;
  const data = await fetchJson(url, { headers: cgHeaders() });
  const attrs = data && data.data && data.data.attributes;
  if (!attrs) return null;
  return {
    name: attrs.name || null,
    symbol: attrs.symbol || null,
    priceUsd: attrs.price_usd != null ? Number(attrs.price_usd) : null,
    fdvUsd: attrs.fdv_usd != null ? Number(attrs.fdv_usd) : null,
    totalReserveUsd: attrs.total_reserve_in_usd != null ? Number(attrs.total_reserve_in_usd) : null,
    volume24h: attrs.volume_usd && attrs.volume_usd.h24 != null ? Number(attrs.volume_usd.h24) : null,
    marketCapUsd: attrs.market_cap_usd != null ? Number(attrs.market_cap_usd) : null,
  };
}

async function fetchTopPools(address) {
  const url = `${CG_BASE}/onchain/networks/solana/tokens/${encodeURIComponent(address)}/pools?page=1`;
  const data = await fetchJson(url, { headers: cgHeaders() });
  const list = (data && data.data) || [];
  return list.map((p) => ({
    address: p.attributes && p.attributes.address,
    name: p.attributes && p.attributes.name,
    createdAt: p.attributes && p.attributes.pool_created_at,
    reserveUsd:
      p.attributes && p.attributes.reserve_in_usd != null ? Number(p.attributes.reserve_in_usd) : null,
  }));
}

async function fetchTopHolders(address) {
  const url = `${CG_BASE}/onchain/networks/solana/tokens/${encodeURIComponent(address)}/top_holders`;
  const data = await fetchJson(url, { headers: cgHeaders() });
  const holders =
    (data && data.data && data.data.attributes && data.data.attributes.holders) || [];
  return holders.map((h) => ({
    address: h.address,
    percentage: h.percentage != null ? Number(h.percentage) : null,
  }));
}

// --- Checks & scoring ---
function buildChecks({ mint, price, onchain, pools, holders, notes }) {
  const checks = [];
  let score = 100;

  // Mint authority
  if (mint) {
    if (mint.mintAuthority) {
      checks.push({
        id: 'mint-authority',
        status: 'bad',
        title: 'Creator can print more tokens',
        detail:
          'The creator of this token can still create new tokens out of thin air. That can make the tokens you hold worth less.',
      });
      score -= 30;
    } else {
      checks.push({
        id: 'mint-authority',
        status: 'ok',
        title: 'No one can print more tokens',
        detail: 'The total supply of this token is fixed. Nobody can create extra tokens.',
      });
    }

    // Freeze authority
    if (mint.freezeAuthority) {
      checks.push({
        id: 'freeze-authority',
        status: 'bad',
        title: 'Creator can freeze your wallet',
        detail:
          'The creator can freeze this token in your wallet, which would stop you from selling or moving it.',
      });
      score -= 30;
    } else {
      checks.push({
        id: 'freeze-authority',
        status: 'ok',
        title: 'No one can freeze your wallet',
        detail: 'Nobody has the power to freeze this token in your wallet.',
      });
    }
  } else {
    checks.push({
      id: 'mint-authority',
      status: 'unknown',
      title: 'Token powers could not be checked',
      detail: 'We could not read this token’s settings from the Solana blockchain right now.',
    });
    checks.push({
      id: 'freeze-authority',
      status: 'unknown',
      title: 'Freeze power could not be checked',
      detail: 'We could not read this token’s settings from the Solana blockchain right now.',
    });
    score -= 10;
  }

  // Liquidity
  let liquidity = null;
  if (onchain && onchain.totalReserveUsd != null) liquidity = onchain.totalReserveUsd;
  else if (pools && pools.length && pools[0].reserveUsd != null) liquidity = pools[0].reserveUsd;

  if (liquidity == null) {
    checks.push({
      id: 'liquidity',
      status: 'unknown',
      title: 'Trading pool size unknown',
      detail: CG_KEY
        ? 'CoinGecko did not return pool data for this token, so we cannot tell how easy it is to sell.'
        : 'Pool size needs a CoinGecko API key, which is not set up here. This check is unavailable in basic mode.',
    });
  } else if (liquidity < 10000) {
    checks.push({
      id: 'liquidity',
      status: 'bad',
      title: 'Very little money in the trading pool',
      detail: `Only about $${Math.round(liquidity).toLocaleString('en-US')} is in the trading pool. With so little money available, selling can be hard and the price can move a lot when you trade.`,
    });
    score -= 25;
  } else if (liquidity < 100000) {
    checks.push({
      id: 'liquidity',
      status: 'warn',
      title: 'Trading pool is on the small side',
      detail: `About $${Math.round(liquidity).toLocaleString('en-US')} is in the trading pool. Selling a large amount may move the price against you.`,
    });
    score -= 10;
  } else {
    checks.push({
      id: 'liquidity',
      status: 'ok',
      title: 'Healthy amount of money in the trading pool',
      detail: `About $${Math.round(liquidity).toLocaleString('en-US')} is in the trading pool, which usually makes buying and selling smoother.`,
    });
  }

  // Pool age
  let poolAgeDays = null;
  if (pools && pools.length && pools[0].createdAt) {
    const created = new Date(pools[0].createdAt).getTime();
    if (!Number.isNaN(created)) poolAgeDays = (Date.now() - created) / 86400000;
  }
  if (poolAgeDays == null) {
    checks.push({
      id: 'pool-age',
      status: 'unknown',
      title: 'Market age unknown',
      detail: CG_KEY
        ? 'CoinGecko did not return a market start date for this token.'
        : 'Market age needs a CoinGecko API key, which is not set up here. This check is unavailable in basic mode.',
    });
  } else if (poolAgeDays < 7) {
    checks.push({
      id: 'pool-age',
      status: 'warn',
      title: 'This token’s market is brand new',
      detail: `The main trading pool opened about ${Math.max(1, Math.floor(poolAgeDays))} day(s) ago. New tokens are much more likely to be scams or to crash.`,
    });
    score -= 15;
  } else {
    checks.push({
      id: 'pool-age',
      status: 'ok',
      title: 'Market has been around for a while',
      detail: `The main trading pool opened about ${Math.floor(poolAgeDays)} days ago.`,
    });
  }

  // Holder concentration
  if (!holders || !holders.length) {
    checks.push({
      id: 'holders',
      status: 'unknown',
      title: 'Biggest holders unknown',
      detail: CG_KEY
        ? 'CoinGecko did not return holder data for this token.'
        : 'Holder data needs a CoinGecko API key, which is not set up here. This check is unavailable in basic mode.',
    });
  } else {
    const top10 = holders
      .slice(0, 10)
      .reduce((sum, h) => sum + (h.percentage || 0), 0);
    if (top10 > 40) {
      checks.push({
        id: 'holders',
        status: 'warn',
        title: 'A few wallets hold most of this token',
        detail: `The 10 biggest wallets hold about ${top10.toFixed(1)}% of all tokens. If one of them sells, the price can drop fast.`,
      });
      score -= 15;
    } else {
      checks.push({
        id: 'holders',
        status: 'ok',
        title: 'Tokens are spread across many wallets',
        detail: `The 10 biggest wallets hold about ${top10.toFixed(1)}% of all tokens, so no small group controls most of the supply.`,
      });
    }
  }

  // 24h price change
  const change = price && price.change24h != null ? price.change24h : null;
  if (change == null) {
    checks.push({
      id: 'price-drop',
      status: 'unknown',
      title: 'Recent price movement unknown',
      detail: 'CoinGecko has no price history for this token, which itself is a warning sign for very new or untraded tokens.',
    });
    if (notes) notes.push('No CoinGecko price found for this token.');
  } else if (change < -30) {
    checks.push({
      id: 'price-drop',
      status: 'bad',
      title: 'Price fell hard in the last 24 hours',
      detail: `The price dropped ${Math.abs(change).toFixed(1)}% in the last 24 hours. Something may be wrong, or big holders may be selling.`,
    });
    score -= 20;
  } else if (change < -10) {
    checks.push({
      id: 'price-drop',
      status: 'warn',
      title: 'Price dropped noticeably today',
      detail: `The price is down ${Math.abs(change).toFixed(1)}% in the last 24 hours.`,
    });
    score -= 5;
  } else {
    checks.push({
      id: 'price-drop',
      status: 'ok',
      title: 'No sudden price crash today',
      detail: `The price changed ${change >= 0 ? '+' : ''}${change.toFixed(1)}% in the last 24 hours.`,
    });
  }

  score = Math.max(0, Math.min(100, Math.round(score)));
  const verdict =
    score >= 75
      ? 'No big red flags found'
      : score >= 45
        ? 'Be careful — some warnings'
        : 'High risk — think twice';

  return { checks, score, verdict };
}

async function runCheck(address) {
  const notes = [];
  const dataSources = { solanaRpc: false, coingeckoPrice: false, coingeckoOnchain: false };

  const [mintRes, priceRes, onchainRes, poolsRes, holdersRes] = await Promise.allSettled([
    fetchMintInfo(address),
    fetchPublicPrice(address),
    CG_KEY ? fetchOnchainToken(address) : Promise.resolve(null),
    CG_KEY ? fetchTopPools(address) : Promise.resolve(null),
    CG_KEY ? fetchTopHolders(address) : Promise.resolve(null),
  ]);

  let mint = null;
  if (mintRes.status === 'fulfilled') {
    mint = mintRes.value;
    dataSources.solanaRpc = true;
  } else if (mintRes.reason && (mintRes.reason.notFound || mintRes.reason.notMint)) {
    const err = new Error(
      mintRes.reason.notMint
        ? 'That address is a Solana account, but it is not a token. Paste a token mint address.'
        : 'That address was not found on the Solana blockchain. Check for typos.'
    );
    err.httpStatus = 404;
    throw err;
  } else {
    notes.push('Solana blockchain lookup failed, so token powers could not be verified.');
  }

  let price = null;
  if (priceRes.status === 'fulfilled' && priceRes.value) {
    price = priceRes.value;
    dataSources.coingeckoPrice = true;
  } else if (priceRes.status === 'rejected' && priceRes.reason && priceRes.reason.code === 429) {
    notes.push('CoinGecko is rate-limiting requests right now; price data may be missing. Try again in a minute.');
  }

  let onchain = null;
  if (onchainRes.status === 'fulfilled' && onchainRes.value) {
    onchain = onchainRes.value;
    dataSources.coingeckoOnchain = true;
    if (!price && onchain.priceUsd != null) {
      price = { usd: onchain.priceUsd, change24h: null };
      dataSources.coingeckoPrice = true;
    }
  } else if (CG_KEY && onchainRes.status === 'rejected') {
    if (onchainRes.reason && onchainRes.reason.code === 429) {
      notes.push('CoinGecko is rate-limiting requests right now; some checks are unavailable.');
    } else {
      notes.push('CoinGecko onchain data was unavailable for this token.');
    }
  }

  const pools = poolsRes.status === 'fulfilled' ? poolsRes.value : null;
  const holders = holdersRes.status === 'fulfilled' ? holdersRes.value : null;
  if (pools || holders) dataSources.coingeckoOnchain = true;

  const { checks, score, verdict } = buildChecks({ mint, price, onchain, pools, holders, notes });

  const payload = {
    token: {
      name: onchain ? onchain.name : null,
      symbol: onchain ? onchain.symbol : null,
      address,
      decimals: mint ? mint.decimals : null,
    },
    price: {
      usd: price ? price.usd : null,
      change24h: price ? price.change24h : null,
    },
    checks,
    score,
    verdict,
    disclaimer: 'This is a quick check, not a guarantee. Any token can still lose value.',
    notes,
    dataSources,
    mode: CG_KEY ? 'full' : 'basic',
    cached: false,
  };
  return payload;
}

// --- HTTP server ---
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (url.pathname === '/api/check') {
    const address = (url.searchParams.get('address') || '').trim();
    if (!isValidAddress(address)) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          error:
            'That does not look like a Solana token address. It should be 32–44 letters and numbers, with no spaces.',
        })
      );
      return;
    }

    const hit = CACHE.get(address);
    if (hit && Date.now() - hit.at < CACHE_MS) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ...hit.payload, cached: true }));
      return;
    }

    try {
      const payload = await runCheck(address);
      CACHE.set(address, { at: Date.now(), payload });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(payload));
    } catch (err) {
      const status = err.httpStatus || 502;
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: err.message || 'Something went wrong while checking this token.' }));
    }
    return;
  }

  // Static files: try public/ first, then the project root (flat layout)
  const rel = url.pathname === '/' ? '/index.html' : url.pathname;
  const candidates = [
    path.normalize(path.join(PUBLIC_DIR, rel)),
    path.normalize(path.join(__dirname, rel)),
  ];
  const safe = candidates.filter(
    (p) => p.startsWith(PUBLIC_DIR) || p.startsWith(__dirname + path.sep)
  );
  if (!safe.length) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  const tryRead = (i) => {
    if (i >= safe.length) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('Not found');
      return;
    }
    fs.readFile(safe[i], (err, data) => {
      if (err) return tryRead(i + 1);
      res.writeHead(200, { 'content-type': MIME[path.extname(safe[i])] || 'application/octet-stream' });
      res.end(data);
    });
  };
  tryRead(0);
});

server.listen(PORT, () => {
  console.log(`BeforeYouSwap running at http://localhost:${PORT} (mode: ${CG_KEY ? 'full' : 'basic, no CoinGecko key'})`);
});

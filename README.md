# BeforeYouSwap

Paste a Solana token address, get a plain-English safety check before you swap.

**Live demo: https://beforeyouswap.netlify.app/**
**Demo video: https://youtu.be/IzEL0bOkxIQ**

BeforeYouSwap is a pre-swap safety check for Solana tokens. You paste a token's mint address and, in seconds, you get a simple verdict — "No big red flags found", "Be careful — some warnings", or "High risk — think twice" — plus a 0–100 safety score and a card for each check, written in plain language with no crypto jargon. It is built for people who are new to crypto and about to swap into a token they know nothing about.

## What it does

For any Solana token mint address, BeforeYouSwap checks:

- **Mint authority** — can the creator still print new tokens and dilute yours?
- **Freeze authority** — can the creator freeze the token in your wallet so you cannot sell?
- **Trading pool size (liquidity)** — is there enough money in the pool to sell without crashing the price?
- **Pool age** — did this market open days ago (risky) or has it been around a while?
- **Holder concentration** — do a few wallets hold most of the supply?
- **Recent price action** — did the price crash in the last 24 hours?

Each check is shown as OK / warning / danger / unknown with a one-paragraph explanation anyone can understand.

## Screenshots

The checker form:

![Checker form](docs/screenshot-home.png)

An established token (Bonk) — all checks pass, with one honest warning: the 10
biggest wallets together hold about 40% of the supply.

![Bonk result](docs/screenshot-bonk.png)

A token launched about a day earlier (Dark Ghost) — the pool holds only about
$1,426 and the market is brand new, so the verdict drops to "Be careful".

![Brand-new token result](docs/screenshot-risky.png)

## Setup

You need Node.js 18 or newer. There are **no dependencies to install** — the server uses only Node built-in modules.

```bash
git clone <this-repo-url>
cd longtail-token-check
cp .env.example .env
# Optional but recommended: edit .env and add your CoinGecko API key (see below)
node server.js
```

Then open http://localhost:8791 in your browser.

Environment variables (in `.env`, or exported in your shell — note: `server.js` reads them from the process environment, so `export` them or use a tool like `dotenv`-free wrapper; the simplest way is `COINGECKO_API_KEY=... node server.js`):

| Variable | Default | Meaning |
|---|---|---|
| `COINGECKO_API_KEY` | _(empty)_ | Your CoinGecko API key. Without it, the app runs in **basic mode**: price + Solana checks only; liquidity, pool age, and holder checks show as "unknown". |
| `COINGECKO_API_BASE` | `https://api.coingecko.com` | Use `https://pro-api.coingecko.com/api/v3` with a Pro/Analyst key. A bare host also works — the app appends `/api/v3` when missing. |
| `COINGECKO_KEY_HEADER` | `x-cg-pro-api-key` | Header used to send the key (`x-cg-demo-api-key` for demo keys on the public API). |
| `PORT` | `8791` | Port the server listens on. |

Never commit your real `.env` file — it is listed in `.gitignore`, and `.env.example` contains no real keys.

## How CoinGecko API is used

CoinGecko data drives the market side of every check. Exact endpoints:

1. **Public price (no key needed)**
   `GET https://api.coingecko.com/api/v3/simple/token_price/solana?contract_addresses=<MINT>&vs_currencies=usd&include_24hr_change=true`
   → current USD price and 24h price change (feeds the price line and the price-crash check).

2. **Onchain token info (key required)**
   `GET {COINGECKO_API_BASE}/onchain/networks/solana/tokens/<MINT>`
   → token name, symbol, `price_usd`, `fdv_usd`, `total_reserve_in_usd` (liquidity check), `volume_usd.h24`, `market_cap_usd`.

3. **Top pools for the token (key required)**
   `GET {COINGECKO_API_BASE}/onchain/networks/solana/tokens/<MINT>/pools`
   → top pool's `reserve_in_usd` and `pool_created_at` (liquidity fallback and pool-age check).

4. **Top holders (key required)**
   `GET {COINGECKO_API_BASE}/onchain/networks/solana/tokens/<MINT>/top_holders`
   → percentage held by the largest wallets (holder-concentration check).

The key is sent in the header named by `COINGECKO_KEY_HEADER` (default `x-cg-pro-api-key`). Each onchain call is wrapped so a failure (including HTTP 429 rate limits) degrades gracefully: that check is marked "unknown" and the rest of the report still loads.

Market data is attributed in the page footer: "Market data from CoinGecko", linking to https://www.coingecko.com.

## How Solana is used

BeforeYouSwap reads the token's own settings **directly from the Solana blockchain** using the Solana JSON RPC:

- `POST https://api.mainnet-beta.solana.com` with method `getAccountInfo` and `encoding: "jsonParsed"` on the mint account the user pasted.
- From the parsed mint data it reads `mintAuthority`, `freezeAuthority`, `supply`, and `decimals`.

This is the source of truth for the two most dangerous checks: whether the creator can still print tokens (mint authority) and whether they can freeze your wallet (freeze authority). No API key is needed and no wallet connection is required — it is a read-only lookup against Solana mainnet.

## Tech notes

- Single-file Node.js server (`server.js`), built-in `http` and global `fetch` only — zero npm dependencies, runs anywhere Node 18+ runs.
- Solana RPC lookup, CoinGecko price, and (when a key is set) the three onchain calls run in parallel; any single failure degrades that check to "unknown" instead of breaking the page.
- Results are cached in memory for 60 seconds per address to stay friendly with API rate limits.
- Scoring: start at 100; mint authority −30, freeze authority −30, liquidity < $10k −25 (< $100k −10), pool younger than 7 days −15, top-10 holders > 40% −15, 24h price drop beyond −30% −20 (−10% to −30% −5). Verdict bands: ≥ 75 "No big red flags found", 45–74 "Be careful — some warnings", < 45 "High risk — think twice".

## Disclaimer

This is a quick check, not a guarantee. Any token can still lose value. BeforeYouSwap does not give financial advice — it only surfaces a few well-known warning signs in plain language.

Built during the Long Tail hackathon (December 2026).

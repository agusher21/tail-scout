# 🔍 Tail Scout

A Telegram research agent for Solana long-tail tokens. Send a ticker or a mint address, get a sourced research card back — price, liquidity, top pools, holder concentration, rug signals. Every number cites the CoinGecko endpoint it came from.

Built for the **Long Tail hackathon** (CoinGecko API × Superteam, Solana), **AI Agents track**. Build window 1–15 Dec 2026. Built from scratch on 2 Dec 2026 — this is a new project, not an extension of an existing one.

## What it does

Paste any Solana token into Telegram:

```
/research BONK
/research DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263
```

Tail Scout returns a research card:

```
Bonk (Bonk)
DezXAZ…B263

Price: $0.000002153  24h: -2.74%
Market cap: $189.45M  •  FDV: $188.71M
24h volume: $6.01M  •  Top-pool liquidity: $246.5K

Top pools
• Bonk / USDC — liq $246.5K, 24h -2.74%, 43,240 txns/24h
• Bonk / SOL — liq $225.6K, 24h -3.94%, 38,136 txns/24h

Security
GT score: 61.9 / 100  •  GT verified ✓
Mint authority: revoked ✓  •  Freeze authority: revoked ✓
Honeypot: unknown  •  Dev holding: 0.00%
Holders: 1,021,022  •  Top 10 hold 40.6%

Read: Lower risk — no major red flags found in the data.
DYOR — this is data, not financial advice.
```

## Who it is for

Anyone about to buy a Solana token they just heard about — especially the long tail (tokens beyond the top 100), where copycats, thin liquidity and live mint authorities are the norm. One message answers: what is this, what is it worth, who holds it, and is anything obviously wrong with it.

## How CoinGecko API is used

CoinGecko is the primary (and, for market data, only) data source. Every section of the card maps to an endpoint:

| Card section | Endpoint |
|---|---|
| Symbol → mint/pool | `GET /onchain/search/pools?query={symbol}` (with API key) |
| Price + 24h change, market cap, 24h volume | `GET /onchain/simple/networks/solana/token_price/{address}` |
| Token overview (price, FDV, market cap, volume, total reserve) | `GET /onchain/networks/solana/tokens/{address}` |
| Top pools (liquidity, 24h change, transactions) | `GET /onchain/networks/solana/tokens/{address}/pools` |
| Security: GT score, holder distribution, mint/freeze authority, honeypot flag, dev holding | `GET /onchain/networks/solana/tokens/{address}/info` |
| Top holders (when an API key is present) | `GET /onchain/networks/solana/tokens/{address}/top_holders` |

Without an API key the bot uses the keyless **GeckoTerminal** API (`api.geckoterminal.com/api/v2`) — the same onchain dataset, lower rate limits. (Verified 2 Dec 2026: the CoinGecko public API rejects keyless `/onchain` calls with 401, and GeckoTerminal has no search endpoint — so keyless symbol resolution uses DexScreener search, re-ranked by GeckoTerminal trust signals so copycat tokens don't win.)

Data is cached 60s, concurrent requests for the same token are deduplicated, and 429s surface as a friendly "try again in a minute" message. Attribution: every card ends with "Data by CoinGecko API".

## How Solana is used

All researched assets are Solana SPL tokens, identified by mint address. The bot reads onchain market data (prices, pools, liquidity, holder distribution, mint/freeze authority) for Solana tokens and, in phase 2, will use Solana RPC (Helius free tier) for holder top-ups and paper-trade settlement checks. No real transactions, no mainnet funds — paper trading only.

## Setup

Requirements: Node.js 20+.

```bash
git clone https://github.com/agusher21/tail-scout.git
cd tail-scout
npm install
cp .env.example .env
```

Fill in `.env`:

- `TELEGRAM_BOT_TOKEN` — from [@BotFather](https://t.me/BotFather) (required to run the bot).
- `COINGECKO_API_KEY` — optional in phase 1. Without it the bot runs keyless via GeckoTerminal. With it (Analyst key from the hackathon form, or a Demo key) the bot uses the CoinGecko Pro/Demo API with search, top holders and higher limits. Set `COINGECKO_KEY_TYPE=pro` (default) or `demo`.
- `PUBLIC_URL` — public URL of your deployment (for `npm run set-webhook`).

## Run

```bash
# Local dev (long polling)
npm run dev

# Test the research pipeline without Telegram (prints cards)
npm run test:research BONK
npm run test:research <mint-address>

# Typecheck / build
npm run typecheck
npm run build
```

## Deploy (Vercel)

The bot runs as a Vercel serverless webhook (`api/webhook.ts`); the landing page is `public/index.html`.

```bash
vercel deploy --prod --yes
# then, once TELEGRAM_BOT_TOKEN is set in the Vercel dashboard:
TELEGRAM_BOT_TOKEN=... PUBLIC_URL=https://<your-app>.vercel.app npm run set-webhook
```

Notes: Vercel Hobby functions cap at 10s. The keyless research path typically answers in 1–4s; the phase-2 LLM memo layer will use instant-ack + async send to stay inside the cap.

## Roadmap

- **Phase 1 (done, 2 Dec 2026):** repo, CoinGecko client (keyless + keyed), symbol/mint resolution with copycat protection, template research card, Telegram bot skeleton, Vercel webhook + landing page.
- **Phase 2:** LLM memo layer (free DeepSeek via SandBase, citation per figure, template fallback), watchlists + paper trades (Upstash Redis free tier, file fallback included), price alerts.
- **Phase 3:** demo video (≤3 min), README screenshots, submission on the Superteam Earn AI Agents listing.

## License

MIT. Data by CoinGecko API.

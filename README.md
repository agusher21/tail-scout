# 🔍 Tail Scout

A Telegram research agent for Solana long-tail tokens. Send a ticker or a mint address, get a sourced research card back — price, liquidity, top pools, holder concentration, rug signals. Every number cites the CoinGecko endpoint it came from.

Built for the **Long Tail hackathon** (CoinGecko API × Superteam, Solana), **AI Agents track**. Build window 1–15 Dec 2026. Built from scratch on 2 Dec 2026 — this is a new project, not an extension of an existing one.

## Demo

- Try the bot: https://t.me/tailscout_banzai_bot
- Demo video (2:07): https://youtu.be/FxHHkNU_7ns
- Landing page: https://tail-scout.vercel.app

## What it does

Paste any Solana token into Telegram:

```
/research BONK
/research DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263
```

Tail Scout returns a research card, plus a short AI memo when the
memo layer is configured (see below):

```
Pudgy Penguins (PENGU)
2zMMhc…uauv

Price: $0.00447  24h: -1.18%
Market cap: $280.99M  •  FDV: $342.96M
24h volume: $456.4K  •  Top-pool liquidity: $2.37M

Top pools
• PENGU / SOL — liq $2.37M, 24h -1.28%, 593 txns/24h
• PENGU / USDC — liq $241.3K, 24h -1.36%, 1,233 txns/24h

Security
GT score: 81.4 / 100  •  GT verified ✓
Mint authority: revoked ✓  •  Freeze authority: revoked ✓
Honeypot: unknown  •  Dev holding: 0.00%
Holders: 562,582  •  Top 10 hold 44.8%

Read: Lower risk — no major red flags found in the data.

Scout memo (AI — figures from the data above)
Pudgy Penguins (PENGU) trades at $0.00447, down 1.18% over 24h, with
a $280,990,000 market cap. Its GT score is 81.4, mint and freeze are
revoked, and it has 562,582 holders with a 44.8% top-10 share [overview].
DYOR — this is data, not financial advice.
```

(The card above is a real reply from the live bot, 2 Dec 2026; the memo
is a real draft from the memo layer on the same data.)

The memo is drafted by DeepSeek V4.1 Flash (free, via SandBase) from
the API data only. Every $ and % figure in the memo is checked against
the research result — a figure that does not match drops the memo and
the template card is sent instead. No key, timeout, or API error ever
blocks the card.

## More commands

```
/watch BONK          — add to your watchlist (max 20)
/watchlist           — your tokens with live prices
/unwatch BONK        — remove from your watchlist

/paper buy BONK 100  — buy $100 (virtual) at the live price
/paper sell BONK 50  — sell $50 (virtual) at the live price
/paper sell BONK all — close the whole position
/paper portfolio     — cash, positions, unrealized + realized PnL

/alert BONK above 0.000003 — one-shot alert, checked on research
/alerts              — list your alerts
/unalert BONK        — remove alerts for a token
```

Paper trading starts at a virtual $10,000 per chat. No real funds, no
wallet, no signing. Watchlists, paper portfolios and alerts are stored
per chat (Upstash Redis when configured, otherwise a local file store
— on Vercel the file store lives in `/tmp`, per-instance and
ephemeral, so Upstash is the durable option). Alerts fire once, the
next time the token is researched, and are then deleted.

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

All researched assets are Solana SPL tokens, identified by mint address. The bot reads onchain market data (prices, pools, liquidity, holder distribution, mint/freeze authority) for Solana tokens. Paper trades are virtual and settle against CoinGecko prices — no real transactions, no mainnet funds.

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
- `SANDBASE_API_KEY` — optional. Without it the bot sends the template card only. With it, DeepSeek V4.1 Flash (free) drafts a short memo on every research card, with a number-validation guard and template fallback. Free key, no card: https://sandbase.ai
- `UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN` — optional. Durable storage for watchlists, paper trades and alerts. Without them the bot uses a local file store (`/tmp` on Vercel, per-instance and ephemeral).
- `PUBLIC_URL` — public URL of your deployment (for `npm run set-webhook`).

## Run

```bash
# Local dev (long polling)
npm run dev

# Test the research pipeline without Telegram (prints cards)
npm run test:research BONK
npm run test:research <mint-address>

# Phase-2 regression tests (memo fallback, watchlist, paper, alerts)
npm run test:phase2
npm run test:top-holders

# Live memo test (needs SANDBASE_API_KEY in env)
npm run test:memo-live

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

Notes: the webhook answers Telegram immediately and runs the update in the background (`waitUntil`), so the research card lands in 1–4s and the LLM memo follows as a second message when ready (~11s). The memo is capped at 35s (configurable via `SANDBASE_MEMO_TIMEOUT_MS`); any memo failure falls back to the template card, so the card always arrives. `vercel.json` sets `maxDuration: 60` for the webhook function.

## Roadmap

- **Phase 1 (done, 2 Dec 2026):** repo, CoinGecko client (keyless + keyed), symbol/mint resolution with copycat protection, template research card, Telegram bot skeleton, Vercel webhook + landing page.
- **Phase 2 (done, 2 Dec 2026):** LLM memo layer (free DeepSeek via SandBase, 2-sentence memo, number-validation guard, template fallback), watchlists, paper trades (virtual $10,000), price alerts.
- **Phase 3:** demo video (≤3 min), README screenshots, submission on the Superteam Earn AI Agents listing.

## License

MIT. Data by CoinGecko API.

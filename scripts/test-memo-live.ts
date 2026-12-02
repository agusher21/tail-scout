/**
 * Live memo test (needs a real SandBase key in SANDBASE_API_KEY).
 * Builds the fabricated PENGU result (verified live numbers, 2 Dec 2026)
 * and drafts a memo through the real API. Prints the memo or "null"
 * (fallback) — never prints the key.
 *
 * Run via the vault-surrogate launcher (key never touches disk/logs):
 *   python3 ~/workspace/long-tail-tail-scout/run-memo-live.py
 *
 * Or with a key already in env:
 *   SANDBASE_API_KEY=... npx tsx scripts/test-memo-live.ts
 */
import { draftMemo } from "../src/memo";
import { ResearchResult } from "../src/types";

// Stand-in mint (starts/ends like the real PENGU mint shown on the live
// card, 2zMMhc…uauv). Offline tests never call an API with it.
const PENGU_MINT = "2zMMhcVQ3J9y7H2Vj2y3x4y5z6u7v8w9x0y1z2uauv";

const result: ResearchResult = {
  query: "pengu",
  mint: PENGU_MINT,
  symbol: "PENGU",
  name: "Pudgy Penguins",
  price: { usd: 0.00447, change24hPct: -1.18, marketCapUsd: 280_990_000, volume24hUsd: 456_400 },
  overview: {
    address: PENGU_MINT,
    name: "Pudgy Penguins",
    symbol: "PENGU",
    decimals: 6,
    priceUsd: 0.00447,
    fdvUsd: 342_960_000,
    marketCapUsd: 280_990_000,
    totalReserveUsd: 2_370_000,
    volume24hUsd: 456_400,
    coingeckoCoinId: "pudgy-penguins",
    websites: [],
    twitterHandle: null,
    telegramHandle: null,
    description: null,
  },
  pools: [
    { address: "p1", name: "PENGU / SOL", dex: null, reserveUsd: 2_370_000, priceUsd: 0.00447, change24hPct: -1.28, volume24hUsd: 100_000, txns24h: { buys: 300, sells: 293 }, createdAt: null },
  ],
  security: {
    gtScore: 81.4,
    gtScoreDetails: null,
    gtVerified: true,
    mintAuthority: "no",
    freezeAuthority: "no",
    isHoneypot: "unknown",
    developerHoldingPct: 0,
    holders: { count: 562_582, top10Pct: 44.8, top11_20Pct: null, top21_40Pct: null, restPct: null, lastUpdated: null },
  },
  topHolders: [{ address: "u6PJ8DtQuPFnfmwHbGFULQ4u4EgjDiyYKjVEsynXq2w", pct: 12.5 }],
  resolvedVia: "coingecko-search",
  provider: "coingecko-pro",
  sources: {
    price: "/onchain/simple/networks/solana/token_price/{address}",
    overview: "/onchain/networks/solana/tokens/{address}",
    pools: "/onchain/networks/solana/tokens/{address}/pools",
    security: "/onchain/networks/solana/tokens/{address}/info",
    holders: "/onchain/networks/solana/tokens/{address}/top_holders",
  },
  fetchedAt: new Date().toISOString(),
};

async function main() {
  const started = Date.now();
  const memo = await draftMemo(result);
  console.log(`draftMemo took ${Date.now() - started}ms`);
  if (memo === null) {
    console.log("MEMO: null (fallback — template card only)");
  } else {
    console.log("MEMO:\n" + memo);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

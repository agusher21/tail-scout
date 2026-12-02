/**
 * Phase-2 regression tests (offline — no network, no Telegram).
 * Run: npm run test:phase2
 *
 * Covers:
 * 1. Memo fallback: no key -> null; fetch throws -> null; hallucinated
 *    $ figure -> null (validation drops it); clean memo -> returned.
 * 2. Memo number validation: good/bad $ and % figures.
 * 3. Watchlist: add / exists / list / remove (FileStore, temp dir).
 * 4. Paper trades: buy / sell partial / sell all / errors (pure math).
 * 5. Alerts: above/below firing, one-shot removal, list/remove.
 */
import { mkdtemp, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { addAlert, checkAlerts, listAlerts, removeAlert } from "../src/alerts";
import { draftMemo, memoPayload, validateMemoNumbers } from "../src/memo";
import { buyPaper, getPaper, sellPaper } from "../src/paper";
import { FileStore } from "../src/store";
import { ResearchResult } from "../src/types";
import { addWatch, listWatches, removeWatch } from "../src/watchlist";

let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) {
    console.log(`  ok: ${name}`);
  } else {
    failures++;
    console.error(`  FAIL: ${name}`, extra ?? "");
  }
}

// Fabricated PENGU result, numbers from the verified live card (2 Dec 2026).
// Stand-in mint (starts/ends like the real PENGU mint shown on the live
// card, 2zMMhc…uauv). Offline tests never call an API with it.
const PENGU_MINT = "2zMMhcVQ3J9y7H2Vj2y3x4y5z6u7v8w9x0y1z2uauv";
function penguResult(): ResearchResult {
  return {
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
      { address: "p2", name: "PENGU / USDC", dex: null, reserveUsd: 241_300, priceUsd: 0.00447, change24hPct: -1.36, volume24hUsd: 50_000, txns24h: { buys: 600, sells: 633 }, createdAt: null },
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
    topHolders: [
      { address: "u6PJ8DtQuPFnfmwHbGFULQ4u4EgjDiyYKjVEsynXq2w", pct: 12.5 },
      { address: "28RWPC6XPxSxUVjd27KiNRtcHVxKtd6cjms7eBcxiqdV", pct: 8.1 },
    ],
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
}

function stubFetch(content: string): typeof fetch {
  return (async () => ({
    ok: true,
    json: async () => ({ choices: [{ message: { content } }] }),
  })) as unknown as typeof fetch;
}

async function testMemo() {
  console.log("memo fallback + validation");
  const r = penguResult();
  const noKey = await draftMemo(r, { ...process.env, SANDBASE_API_KEY: "" });
  check("no key -> null (template card)", noKey === null);

  const throwingFetch = (async () => {
    throw new Error("network down");
  }) as unknown as typeof fetch;
  const threw = await draftMemo(r, { SANDBASE_API_KEY: "test-key" }, throwingFetch);
  check("fetch throws -> null", threw === null);

  const badMemo =
    "• PENGU trades at $0.99 with 24h -1.18% [price].\n• Top 10 hold 44.8% [security].";
  const bad = await draftMemo(r, { SANDBASE_API_KEY: "test-key" }, stubFetch(badMemo));
  check("hallucinated $0.99 -> null", bad === null);

  const badPct =
    "• PENGU trades at $0.00447 with 24h -1.18% [price].\n• Top 10 hold 99.9% [security].";
  const bad2 = await draftMemo(r, { SANDBASE_API_KEY: "test-key" }, stubFetch(badPct));
  check("hallucinated 99.9% -> null", bad2 === null);

  const goodMemo =
    "• PENGU trades at $0.00447, down 1.18% in 24h, with a $280.99M market cap [price].\n• Top pools hold $2.37M in liquidity [pools].\n• GT score 81.4, mint and freeze revoked; top 10 hold 44.8% [security].";
  const good = await draftMemo(r, { SANDBASE_API_KEY: "test-key" }, stubFetch(goodMemo));
  check("clean memo -> returned", good === goodMemo, good);

  check(
    "validate: $280.99M + 44.8% pass",
    validateMemoNumbers("mcap $280.99M, top 10 hold 44.8%", r),
  );
  check(
    "validate: $999M fails",
    !validateMemoNumbers("mcap $999M", r),
  );
  check(
    "validate: no figures passes (qualitative)",
    validateMemoNumbers("Liquidity looks healthy.", r),
  );

  // Payload rounding: raw API floats must reach the model pre-rounded
  // (live PENGU memo copied "$0.004438825524115921" verbatim, 2 Dec).
  const raw = penguResult();
  raw.price = { usd: 0.004438825524115921, change24hPct: -1.7005317866435277, marketCapUsd: 279026330.62032866, volume24hUsd: 460500.123456 };
  if (raw.security) {
    raw.security.gtScore = 81.4025974025974;
    if (raw.security.holders) raw.security.holders.top10Pct = 44.7562;
  }
  const payload = memoPayload(raw);
  check("payload rounds price to 6 sig figs", payload.price_usd === 0.00443883, payload.price_usd);
  check("payload rounds change to 2dp", payload.change_24h_pct === -1.7, payload.change_24h_pct);
  check("payload rounds mcap to whole $", payload.market_cap_usd === 279026331, payload.market_cap_usd);
  check("payload rounds GT to 1dp", payload.gt_score === 81.4, payload.gt_score);
  check("payload rounds top10 to 2dp", payload.top10_pct === 44.76, payload.top10_pct);
  check(
    "payload has no long raw decimals",
    !/0\.004438825524115921|279026330\.62032866|81\.4025974025974/.test(JSON.stringify(payload)),
  );
  const roundedMemo =
    "PENGU trades at $0.00444, down 1.7% in 24h, with a $279M market cap [price]. GT score 81.4, mint and freeze revoked, 562,582 holders, top 10 hold 44.76% [security].";
  check("rounded memo validates against raw numbers", validateMemoNumbers(roundedMemo, raw));

  // Retry: one retry on a transient 503, none on a 401.
  let calls503 = 0;
  const flaky503 = (async () => {
    calls503++;
    if (calls503 === 1) return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, json: async () => ({ choices: [{ message: { content: goodMemo } }] }) };
  }) as unknown as typeof fetch;
  const retried = await draftMemo(r, { SANDBASE_API_KEY: "test-key" }, flaky503);
  check("503 -> one retry, memo returned", retried === goodMemo && calls503 === 2, { retried, calls503 });

  let calls401 = 0;
  const bad401 = (async () => {
    calls401++;
    return { ok: false, status: 401, json: async () => ({}) };
  }) as unknown as typeof fetch;
  const refused = await draftMemo(r, { SANDBASE_API_KEY: "test-key" }, bad401);
  check("401 -> no retry, null", refused === null && calls401 === 1, calls401);
}

async function testWatchlist() {
  console.log("watchlist");
  const dir = await mkdtemp(join(tmpdir(), "tail-scout-watch-"));
  try {
    const store = new FileStore(dir);
    check("empty list", (await listWatches(store, 123)).length === 0);
    check("add -> added", (await addWatch(store, 123, PENGU_MINT, "PENGU", "Pudgy Penguins")) === "added");
    check("add again -> exists", (await addWatch(store, 123, PENGU_MINT, "PENGU", "Pudgy Penguins")) === "exists");
    const list = await listWatches(store, 123);
    check("list has 1", list.length === 1 && list[0].symbol === "PENGU");
    check("remove -> true", await removeWatch(store, 123, PENGU_MINT));
    check("remove again -> false", !(await removeWatch(store, 123, PENGU_MINT)));
    check("list empty again", (await listWatches(store, 123)).length === 0);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function testPaper() {
  console.log("paper trades");
  const dir = await mkdtemp(join(tmpdir(), "tail-scout-paper-"));
  try {
    const store = new FileStore(dir);
    const start = await getPaper(store, 123);
    check("starts at $10,000", start.cash === 10_000 && Object.keys(start.positions).length === 0);
    const buy = await buyPaper(store, 123, PENGU_MINT, "PENGU", "Pudgy Penguins", 100, 0.00447);
    check("buy 100 -> qty ~22371", Math.abs(buy.qty - 100 / 0.00447) < 0.01);
    check("cash 9900 after buy", Math.abs(buy.state.cash - 9_900) < 1e-9);
    const sell = await sellPaper(store, 123, PENGU_MINT, 50, 0.005);
    check("sell $50 -> realized PnL > 0", sell.realizedPnl > 0, sell.realizedPnl);
    const after = await getPaper(store, 123);
    check("position remains after partial sell", Object.keys(after.positions).length === 1);
    const sellAll = await sellPaper(store, 123, PENGU_MINT, null, 0.005);
    check("sell all empties position", Object.keys(sellAll.state.positions).length === 0);
    let threw = false;
    try {
      await buyPaper(store, 123, PENGU_MINT, "PENGU", "Pudgy Penguins", 999_999, 0.00447);
    } catch {
      threw = true;
    }
    check("buy over cash throws", threw);
    threw = false;
    try {
      await sellPaper(store, 123, PENGU_MINT, 10, 0.005);
    } catch {
      threw = true;
    }
    check("sell with no position throws", threw);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function testAlerts() {
  console.log("alerts");
  const dir = await mkdtemp(join(tmpdir(), "tail-scout-alerts-"));
  try {
    const store = new FileStore(dir);
    check("add above -> added", (await addAlert(store, 123, PENGU_MINT, "PENGU", "above", 0.005)) === "added");
    check("add below -> added", (await addAlert(store, 123, PENGU_MINT, "PENGU", "below", 0.004)) === "added");
    check("no fire below threshold", (await checkAlerts(store, 123, PENGU_MINT, 0.00447)).length === 0);
    const fired = await checkAlerts(store, 123, PENGU_MINT, 0.0051);
    check("fires above alert once", fired.length === 1 && fired[0].direction === "above");
    const remaining = await listAlerts(store, 123);
    check("fired alert removed, below remains", remaining.length === 1 && remaining[0].direction === "below");
    const fired2 = await checkAlerts(store, 123, PENGU_MINT, 0.0039);
    check("fires below alert", fired2.length === 1 && fired2[0].direction === "below");
    check("all fired -> empty", (await listAlerts(store, 123)).length === 0);
    await addAlert(store, 123, PENGU_MINT, "PENGU", "above", 0.01);
    const listed = await listAlerts(store, 123);
    check("removeAlert by id", (await removeAlert(store, 123, listed[0].id)) === true);
    check("removeAlert missing -> false", (await removeAlert(store, 123, "nope")) === false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function main() {
  await testMemo();
  await testWatchlist();
  await testPaper();
  await testAlerts();
  if (failures > 0) {
    console.error(`\n${failures} FAILURE(S)`);
    process.exit(1);
  }
  console.log("\nALL PHASE-2 TESTS PASS");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

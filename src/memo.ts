/**
 * LLM memo layer (phase 2).
 *
 * SandBase DeepSeek V4.1 Flash (free, OpenAI-compatible) drafts a short
 * analyst memo from the research result. The model receives ONLY the
 * normalized API data as JSON and must cite the source key behind every
 * figure ([price] [pools] [security] [holders] [overview]).
 *
 * Anti-hallucination guard: every $ figure and % figure in the memo is
 * checked against the numbers in the ResearchResult (2% relative
 * tolerance for money, 1.0 point for percentages). Any figure that does
 * not match drops the whole memo — the template card is sent instead.
 *
 * The memo is a bonus, never a blocker: no key, timeout, API error or
 * failed validation all degrade to no second message (null) — the
 * template card is already delivered. The memo runs in the background
 * task (waitUntil) with a 25s cap, as a follow-up message after the
 * card; it never blocks the webhook response.
 */
import { ResearchResult } from "./types";

const SANDBASE_BASE = "https://api.sandbase.ai/v1";
const SANDBASE_MODEL = "deepseek/deepseek-v4.1-flash:free";
/**
 * 35s budget: the memo runs inside the background task (waitUntil),
 * not the webhook response, so it is no longer squeezed by the 10s
 * webhook cap. Measured 2 Dec 2026: deepseek-v4.1-flash:free takes
 * ~11-17s to answer a 2-sentence memo (it reasons at length; SandBase
 * appears to ignore reasoning_effort minimal). The old 5s cap killed
 * every call with AbortError. 35s leaves room for one retry after a
 * transient 503 (seen live 2 Dec 14:08). Total background work is
 * ~40s worst case (research 1-4s + memo + retry), inside maxDuration 60.
 * Overridable via SANDBASE_MEMO_TIMEOUT_MS (local testing / tuning). */
const DEFAULT_MEMO_TIMEOUT_MS = 35_000;
const MEMO_MAX_TOKENS = 800;
const MEMO_MAX_CHARS = 1_200;
// Browser User-Agent: SandBase sits behind bot checks; a bare node fetch
// UA can be refused (same class of issue as the Groq 1010 block).
const UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36";

/** Round numbers before the model sees them: the API returns full-precision
 * floats and the model copies them verbatim, so a raw payload produces
 * memo lines like "$0.004438825524115921" (seen live on PENGU, 2 Dec). */
const roundUsd = (v: number | null | undefined): number | null =>
  v == null ? null : Math.round(v);
const roundPct = (v: number | null | undefined): number | null =>
  v == null ? null : Math.round(v * 100) / 100;
const round1 = (v: number | null | undefined): number | null =>
  v == null ? null : Math.round(v * 10) / 10;
const roundPrice = (v: number | null | undefined): number | null =>
  v == null ? null : Number(v.toPrecision(6));

/** Compact data payload for the model — numbers only, no prose. */
export function memoPayload(r: ResearchResult): Record<string, unknown> {
  const price = r.price ?? null;
  return {
    token: `${r.name ?? "Unknown"} (${r.symbol ?? "?"})`,
    mint: r.mint,
    price_usd: roundPrice(price?.usd ?? r.overview?.priceUsd ?? null),
    change_24h_pct: roundPct(price?.change24hPct ?? null),
    market_cap_usd: roundUsd(price?.marketCapUsd ?? r.overview?.marketCapUsd ?? null),
    fdv_usd: roundUsd(r.overview?.fdvUsd ?? null),
    volume_24h_usd: roundUsd(price?.volume24hUsd ?? r.overview?.volume24hUsd ?? null),
    top_pool_liquidity_usd: roundUsd(r.pools[0]?.reserveUsd ?? r.overview?.totalReserveUsd ?? null),
    pools: r.pools.map((p) => ({
      name: p.name,
      liq_usd: roundUsd(p.reserveUsd),
      chg_24h_pct: roundPct(p.change24hPct),
      txns_24h: p.txns24h ? p.txns24h.buys + p.txns24h.sells : null,
    })),
    gt_score: round1(r.security?.gtScore ?? null),
    gt_verified: r.security?.gtVerified ?? null,
    mint_revoked: r.security?.mintAuthority === "no",
    freeze_revoked: r.security?.freezeAuthority === "no",
    honeypot: r.security?.isHoneypot ?? null,
    dev_holding_pct: roundPct(r.security?.developerHoldingPct ?? null),
    holders: r.security?.holders?.count ?? null,
    top10_pct: roundPct(r.security?.holders?.top10Pct ?? null),
    top_holders: (r.topHolders ?? []).slice(0, 3).map((h) => ({
      address: `${h.address.slice(0, 4)}…${h.address.slice(-4)}`,
      pct: roundPct(h.pct),
    })),
    verdict: r.security
      ? r.security.mintAuthority === "yes" ||
        r.security.freezeAuthority === "yes" ||
        r.security.isHoneypot === "yes"
        ? "high"
        : (r.security.gtScore ?? 0) >= 60
          ? "lower"
          : (r.security.gtScore ?? 0) >= 30
            ? "mixed"
            : "high"
      : "unknown",
    sources: r.sources,
  };
}

const SYSTEM_PROMPT = [
  "Write a 2-sentence memo about this Solana token. Plain text, no markdown.",
  "Sentence 1: price, 24h change, market cap. Sentence 2: GT score, mint/freeze status, holders and top-10 share, ending with a short takeaway on what stands out most.",
  "Use only numbers from the JSON below. Format large dollar amounts compactly ($279M, $341M, $2.37M); round percentages to at most 2 decimals and prices to 4-6 significant digits; never emit long raw decimals. End with one source tag like [price]. No advice, no predictions.",
].join(" ");

/** Chat messages sent to the model (exported for debugging/tests). */
export function memoMessages(r: ResearchResult): { role: string; content: string }[] {
  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: JSON.stringify(memoPayload(r)) },
  ];
}
export function referenceNumbers(r: ResearchResult): number[] {
  const nums: number[] = [];
  const push = (v: number | null | undefined) => {
    if (typeof v === "number" && Number.isFinite(v)) nums.push(v);
  };
  const p = r.price;
  push(p?.usd);
  push(p?.change24hPct);
  push(p?.marketCapUsd);
  push(p?.volume24hUsd);
  const o = r.overview;
  push(o?.priceUsd);
  push(o?.fdvUsd);
  push(o?.marketCapUsd);
  push(o?.totalReserveUsd);
  push(o?.volume24hUsd);
  for (const pool of r.pools) {
    push(pool.reserveUsd);
    push(pool.priceUsd);
    push(pool.change24hPct);
    push(pool.volume24hUsd);
    if (pool.txns24h) {
      push(pool.txns24h.buys + pool.txns24h.sells);
    }
  }
  const s = r.security;
  push(s?.gtScore);
  push(s?.developerHoldingPct);
  push(s?.holders?.count);
  push(s?.holders?.top10Pct);
  push(s?.holders?.top11_20Pct);
  push(s?.holders?.top21_40Pct);
  push(s?.holders?.restPct);
  for (const h of r.topHolders ?? []) push(h.pct);
  return nums;
}

const MONEY_RE = /\$([\d,]+(?:\.\d+)?)\s*([KMB])?/g;
const PCT_RE = /(-?\d+(?:\.\d+)?)\s*%/g;
const MULT: Record<string, number> = { K: 1e3, M: 1e6, B: 1e9 };

function moneyMatches(value: number, refs: number[]): boolean {
  return refs.some((ref) => {
    if (ref === 0) return value === 0;
    const tol = Math.max(Math.abs(ref) * 0.02, 0.0005);
    return Math.abs(value - ref) <= tol;
  });
}

function pctMatches(value: number, refs: number[]): boolean {
  // Match on magnitude too: a memo writes "down 1.18%" for a -1.18%
  // change (the sign lives in the word, not the figure).
  return refs.some(
    (ref) =>
      Math.abs(value - ref) <= 1.0 ||
      Math.abs(Math.abs(value) - Math.abs(ref)) <= 1.0,
  );
}

/**
 * True when every $ figure and % figure in the memo matches a number in
 * the research result. Bare counts/ranks are not checked (too noisy).
 * A memo with no money/percent figures passes (purely qualitative).
 */
export function validateMemoNumbers(memo: string, r: ResearchResult): boolean {
  const refs = referenceNumbers(r);
  for (const m of memo.matchAll(MONEY_RE)) {
    const raw = parseFloat(m[1].replace(/,/g, ""));
    const value = raw * (m[2] ? MULT[m[2]] : 1);
    if (!moneyMatches(value, refs)) return false;
  }
  for (const m of memo.matchAll(PCT_RE)) {
    const value = parseFloat(m[1]);
    if (!pctMatches(value, refs)) return false;
  }
  return true;
}

export function escHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/** Memo block appended to the template card (HTML-escaped). */
export function memoSection(memo: string): string {
  const lines = memo
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  return `\n<b>Scout memo</b> (AI — figures from the data above)\n${lines.map((l) => escHtml(l)).join("\n")}`;
}

/**
 * Draft the memo. Returns null on any failure (no key, timeout, API
 * error, empty reply, failed number validation) — the caller sends the
 * template card instead. One retry on a transient provider failure
 * (429 / 5xx) inside the same timeout budget: the free model 503s
 * under load (seen live 2 Dec 14:08). `fetchImpl` exists for tests.
 */
export async function draftMemo(
  r: ResearchResult,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const key = (env.SANDBASE_API_KEY || "").trim();
  if (!key) {
    console.warn("[memo] skipped: SANDBASE_API_KEY not set");
    return null;
  }
  const started = Date.now();
  const timeoutMs =
    parseInt(env.SANDBASE_MEMO_TIMEOUT_MS || "", 10) ||
    DEFAULT_MEMO_TIMEOUT_MS;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    let res: Response | null = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      res = await fetchImpl(`${SANDBASE_BASE}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${key}`,
          "Content-Type": "application/json",
          "User-Agent": UA,
          Accept: "application/json",
        },
        body: JSON.stringify({
          model: SANDBASE_MODEL,
          messages: memoMessages(r),
          temperature: 0.2,
          max_tokens: MEMO_MAX_TOKENS,
          // DeepSeek V4.1 Flash reasons at length before answering; a
          // minimal reasoning budget keeps the reply inside the token cap
          // (ignored by backends that do not support it).
          reasoning_effort: "minimal",
        }),
        signal: ctrl.signal,
      });
      if (res.ok) break;
      if (attempt === 1 && (res.status === 429 || res.status >= 500)) {
        console.warn(`[memo] SandBase HTTP ${res.status}, retrying once`);
        await new Promise((r) => setTimeout(r, 3000));
        continue;
      }
      console.warn(`[memo] SandBase HTTP ${res.status}`);
      return null;
    }
    if (!res || !res.ok) {
      console.warn(`[memo] SandBase HTTP ${res?.status ?? "?"}`);
      return null;
    }
    const data = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
    };
    const text = (data.choices?.[0]?.message?.content ?? "").trim();
    if (!text) {
      console.warn("[memo] empty reply from model");
      return null;
    }
    if (text.length > MEMO_MAX_CHARS) {
      console.warn(`[memo] reply too long (${text.length} chars)`);
      return null;
    }
    if (!validateMemoNumbers(text, r)) {
      console.warn("[memo] number validation failed");
      return null;
    }
    console.log(`[memo] ok in ${Date.now() - started}ms`);
    return text;
  } catch (err) {
    console.warn(
      `[memo] fetch failed: ${err instanceof Error ? err.name : "unknown"}`,
    );
    return null;
  } finally {
    clearTimeout(timer);
  }
}

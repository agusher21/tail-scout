/**
 * Research pipeline: query (mint address or symbol) -> ResearchResult.
 * - Mint address (base58, 32-44 chars) is used directly.
 * - Symbol: CoinGecko /onchain/search when an API key is present,
 *   otherwise DexScreener search (free, keyless) — pick the highest
 *   liquidity Solana pair.
 * - Fetches price, overview, pools, security info and (best-effort)
 *   top holders in parallel. One cached batch, 60s TTL (client-side).
 * - Never invents numbers: every field comes from an API response or
 *   is null (shown as "n/a" on the card).
 */
import { CoinGeckoClient } from "./coingecko";
import { NotFoundError, ResearchResult } from "./types";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DEXSCREENER_SEARCH = "https://api.dexscreener.com/latest/dex/search";

export function isMintAddress(q: string): boolean {
  return BASE58.test(q.trim());
}

interface DexPair {
  chainId?: string;
  baseToken?: { address?: string; symbol?: string; name?: string };
  liquidity?: { usd?: number };
}

/**
 * Symbol resolution via DexScreener (keyless). Liquidity alone is NOT
 * enough: copycat tokens share the same name/symbol and can outrank the
 * real token on one pool's liquidity (verified live 2 Dec 2026: "BONK"
 * first resolved to a copycat, 84 holders, top-10 100%). So we take the
 * top distinct mints by liquidity and re-rank them by GeckoTerminal
 * trust signals: GT-verified first, then GT score, then holder count.
 */
async function resolveViaDexScreener(
  client: CoinGeckoClient,
  symbol: string,
): Promise<{
  mint: string;
  symbol: string | null;
  name: string | null;
}> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetch(
      `${DEXSCREENER_SEARCH}?q=${encodeURIComponent(symbol)}`,
      { signal: ctrl.signal },
    );
    if (!res.ok) throw new Error(`DexScreener search HTTP ${res.status}`);
    const data = (await res.json()) as { pairs?: DexPair[] };
    const seen = new Set<string>();
    const candidates: DexPair[] = [];
    for (const p of (data.pairs ?? [])
      .filter((p) => p.chainId === "solana" && p.baseToken?.address)
      .sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0))) {
      const mint = p.baseToken!.address!;
      if (seen.has(mint)) continue;
      seen.add(mint);
      candidates.push(p);
      if (candidates.length >= 5) break;
    }
    if (candidates.length === 0) throw new NotFoundError(`symbol ${symbol}`);
    if (candidates.length === 1) {
      const p = candidates[0];
      return {
        mint: p.baseToken!.address!,
        symbol: p.baseToken?.symbol ?? null,
        name: p.baseToken?.name ?? null,
      };
    }
    // Re-rank by trust signals from the /info endpoint.
    const scored = await Promise.all(
      candidates.map(async (p) => {
        const mint = p.baseToken!.address!;
        let score = Math.log10((p.liquidity?.usd ?? 0) + 1); // tiebreak only
        try {
          const info = await client.tokenInfo(mint);
          if (info?.gtVerified) score += 1000;
          score += (info?.gtScore ?? 0) * 10;
          score += Math.log10((info?.holders?.count ?? 0) + 1) * 10;
        } catch {
          // info unavailable: keep liquidity-only score
        }
        return { mint, symbol: p.baseToken?.symbol ?? null, name: p.baseToken?.name ?? null, score };
      }),
    );
    scored.sort((a, b) => b.score - a.score);
    const best = scored[0];
    return { mint: best.mint, symbol: best.symbol, name: best.name };
  } finally {
    clearTimeout(t);
  }
}

export async function resolveQuery(
  client: CoinGeckoClient,
  query: string,
): Promise<{
  mint: string;
  symbol: string | null;
  name: string | null;
  via: ResearchResult["resolvedVia"];
}> {
  const q = query.trim();
  if (!q) throw new Error("Empty query — send a mint address or a symbol.");
  if (isMintAddress(q)) {
    return { mint: q, symbol: null, name: null, via: "mint" };
  }
  if (client.provider !== "geckoterminal") {
    const hits = await client.searchPools(q);
    const best = hits[0];
    if (!best) throw new NotFoundError(`symbol ${q}`);
    return { mint: best.mint, symbol: best.symbol, name: best.name, via: "coingecko-search" };
  }
  const hit = await resolveViaDexScreener(client, q);
  return { ...hit, via: "dexscreener-search" };
}

export async function researchToken(
  client: CoinGeckoClient,
  query: string,
): Promise<ResearchResult> {
  const resolved = await resolveQuery(client, query);
  const { mint } = resolved;
  const [price, overview, pools, security, topHolders] = await Promise.all([
    client.tokenPrice(mint).catch((e) => {
      if (e instanceof NotFoundError) return null;
      throw e;
    }),
    client.tokenOverview(mint).catch((e) => {
      if (e instanceof NotFoundError) return null;
      throw e;
    }),
    client.tokenPools(mint).catch((e) => {
      if (e instanceof NotFoundError) return [];
      throw e;
    }),
    client.tokenInfo(mint).catch((e) => {
      if (e instanceof NotFoundError) return null;
      throw e;
    }),
    client.topHolders(mint),
  ]);
  if (!overview && !price && pools.length === 0 && !security) {
    throw new NotFoundError(`token ${mint}`);
  }
  const p = client.paths();
  return {
    query,
    mint,
    symbol: overview?.symbol ?? resolved.symbol,
    name: overview?.name ?? resolved.name,
    price,
    overview,
    pools,
    security,
    topHolders,
    resolvedVia: resolved.via,
    provider: client.provider,
    sources: {
      price: `${p.price}/{address}`,
      overview: `${p.token}/{address}`,
      pools: p.pools,
      security: p.info,
      holders: p.topHolders,
    },
    fetchedAt: new Date().toISOString(),
  };
}

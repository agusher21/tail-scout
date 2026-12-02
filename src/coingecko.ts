/**
 * CoinGecko / GeckoTerminal onchain client.
 *
 * Provider selection (env):
 * - COINGECKO_API_KEY set + COINGECKO_KEY_TYPE=pro (default)
 *   -> https://pro-api.coingecko.com/api/v3, header x-cg-pro-api-key
 * - COINGECKO_API_KEY set + COINGECKO_KEY_TYPE=demo
 *   -> https://api.coingecko.com/api/v3, header x-cg-demo-api-key
 * - No key -> https://api.geckoterminal.com/api/v2 (keyless, same dataset,
 *   lower rate limits). NOTE (verified 2 Dec 2026): the CoinGecko PUBLIC
 *   api (api.coingecko.com) REJECTS keyless /onchain calls with 401, so
 *   there is no keyless CoinGecko onchain path — GeckoTerminal is the
 *   keyless provider. Non-onchain endpoints (e.g. /simple/price) still
 *   work keyless on api.coingecko.com.
 *
 * Verified live 2 Dec 2026:
 * - GeckoTerminal /search 404s (no search endpoint) -> symbol resolution
 *   falls back to DexScreener search (free, keyless) in research.ts.
 * - /top_holders returns 401 without a key -> holder concentration comes
 *   from the /info endpoint's distribution_percentage instead.
 */
import {
  NotFoundError,
  PoolSummary,
  RateLimitedError,
  SecurityInfo,
  TokenOverview,
  TokenPrice,
  TopHolder,
} from "./types";

export type Provider = "coingecko-pro" | "coingecko-demo" | "geckoterminal";

const CG_PRO_BASE = "https://pro-api.coingecko.com/api/v3";
const CG_DEMO_BASE = "https://api.coingecko.com/api/v3";
const GT_BASE = "https://api.geckoterminal.com/api/v2";

const CACHE_TTL_MS = 60_000;

interface CacheEntry {
  at: number;
  data: unknown;
}

function num(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "string" ? parseFloat(v) : (v as number);
  return Number.isFinite(n) ? n : null;
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.length > 0 ? v : null;
}

export class CoinGeckoClient {
  readonly provider: Provider;
  private readonly base: string;
  private readonly headers: Record<string, string>;
  /** onchain path prefix: "/onchain" for CoinGecko, "" for GeckoTerminal */
  private readonly prefix: string;
  private cache = new Map<string, CacheEntry>();
  private inflight = new Map<string, Promise<unknown>>();

  constructor(env: NodeJS.ProcessEnv = process.env) {
    const key = (env.COINGECKO_API_KEY || "").trim();
    const keyType = (env.COINGECKO_KEY_TYPE || "pro").trim().toLowerCase();
    if (key && keyType === "demo") {
      this.provider = "coingecko-demo";
      this.base = CG_DEMO_BASE;
      this.headers = { "x-cg-demo-api-key": key, accept: "application/json" };
      this.prefix = "/onchain";
    } else if (key) {
      this.provider = "coingecko-pro";
      this.base = CG_PRO_BASE;
      this.headers = { "x-cg-pro-api-key": key, accept: "application/json" };
      this.prefix = "/onchain";
    } else {
      this.provider = "geckoterminal";
      this.base = GT_BASE;
      this.headers = { accept: "application/json" };
      this.prefix = "";
    }
  }

  private async getJson(path: string): Promise<unknown> {
    const cached = this.cache.get(path);
    if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.data;
    const pending = this.inflight.get(path);
    if (pending) return pending;

    const p = (async () => {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 10_000);
      try {
        const res = await fetch(`${this.base}${path}`, {
          headers: this.headers,
          signal: ctrl.signal,
        });
        if (res.status === 429) {
          const ra = res.headers.get("retry-after");
          throw new RateLimitedError(ra ? parseInt(ra, 10) : null);
        }
        if (res.status === 401) {
          const err = new Error(`Unauthorized (401) for ${path}`) as Error & {
            status?: number;
          };
          err.status = 401;
          throw err;
        }
        if (res.status === 404) throw new NotFoundError(path);
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${path}`);
        const data = (await res.json()) as unknown;
        this.cache.set(path, { at: Date.now(), data });
        return data;
      } finally {
        clearTimeout(t);
        this.inflight.delete(path);
      }
    })();
    this.inflight.set(path, p);
    return p;
  }

  /** Endpoint paths, for source citations on the card. */
  paths() {
    return {
      search: `${this.prefix}/search/pools`,
      price: `${this.prefix}/simple/networks/solana/token_price`,
      token: `${this.prefix}/networks/solana/tokens`,
      pools: `${this.prefix}/networks/solana/tokens/{address}/pools`,
      info: `${this.prefix}/networks/solana/tokens/{address}/info`,
      topHolders: `${this.prefix}/networks/solana/tokens/{address}/top_holders`,
    };
  }

  /** Symbol -> pools. CoinGecko only — GeckoTerminal has no search endpoint. */
  async searchPools(query: string): Promise<
    { mint: string; symbol: string | null; name: string | null }[]
  > {
    if (this.provider === "geckoterminal") {
      throw new Error("search is unavailable on the keyless provider");
    }
    const data = (await this.getJson(
      `${this.prefix}/search/pools?query=${encodeURIComponent(query)}`,
    )) as {
      data?: {
        id: string;
        attributes?: { base_token_symbol?: string; name?: string };
        relationships?: { base_token?: { data?: { id?: string } } };
      }[];
    };
    const out: { mint: string; symbol: string | null; name: string | null }[] =
      [];
    for (const p of data.data ?? []) {
      const id = p.relationships?.base_token?.data?.id ?? "";
      const mint = id.replace(/^solana_/, "");
      if (!mint) continue;
      out.push({
        mint,
        symbol: str(p.attributes?.base_token_symbol),
        name: str(p.attributes?.name),
      });
    }
    return out;
  }

  async tokenPrice(mint: string): Promise<TokenPrice | null> {
    const path =
      `${this.prefix}/simple/networks/solana/token_price/${mint}` +
      `?include_24hr_price_change=true&include_market_cap=true&include_24hr_vol=true`;
    const data = (await this.getJson(path)) as {
      data?: {
        attributes?: {
          token_prices?: Record<string, string>;
          market_cap_usd?: Record<string, string | null>;
          h24_volume_usd?: Record<string, string | null>;
          h24_price_change_percentage?: Record<string, string | null>;
        };
      };
    };
    const a = data.data?.attributes;
    if (!a) return null;
    return {
      usd: num(a.token_prices?.[mint]),
      change24hPct: num(a.h24_price_change_percentage?.[mint]),
      marketCapUsd: num(a.market_cap_usd?.[mint]),
      volume24hUsd: num(a.h24_volume_usd?.[mint]),
    };
  }

  async tokenOverview(mint: string): Promise<TokenOverview | null> {
    const data = (await this.getJson(
      `${this.prefix}/networks/solana/tokens/${mint}`,
    )) as { data?: { attributes?: Record<string, unknown> } };
    const a = data.data?.attributes;
    if (!a) return null;
    const vol = (a.volume_usd as Record<string, unknown> | undefined) ?? {};
    return {
      address: str(a.address) ?? mint,
      name: str(a.name),
      symbol: str(a.symbol),
      decimals: num(a.decimals),
      priceUsd: num(a.price_usd),
      fdvUsd: num(a.fdv_usd),
      marketCapUsd: num(a.market_cap_usd),
      totalReserveUsd: num(a.total_reserve_in_usd),
      volume24hUsd: num(vol.h24),
      coingeckoCoinId: str(a.coingecko_coin_id),
      websites: Array.isArray(a.websites)
        ? (a.websites as unknown[]).filter((w): w is string => typeof w === "string")
        : [],
      twitterHandle: str(a.twitter_handle),
      telegramHandle: str(a.telegram_handle),
      description: str(a.description),
    };
  }

  async tokenPools(mint: string, limit = 3): Promise<PoolSummary[]> {
    const data = (await this.getJson(
      `${this.prefix}/networks/solana/tokens/${mint}/pools?page=1`,
    )) as { data?: { attributes?: Record<string, unknown> }[] };
    const out: PoolSummary[] = [];
    for (const p of (data.data ?? []).slice(0, limit)) {
      const a = p.attributes ?? {};
      const chg = (a.price_change_percentage as Record<string, unknown> | undefined) ?? {};
      const tx = (a.transactions as Record<string, unknown> | undefined) ?? {};
      const h24 = (tx.h24 as Record<string, unknown> | undefined) ?? {};
      const vol = (a.volume_usd as Record<string, unknown> | undefined) ?? {};
      out.push({
        address: str(a.address) ?? "",
        name: str(a.name) ?? "",
        dex: null, // pool payloads carry no dex id on this endpoint
        reserveUsd: num(a.reserve_in_usd),
        priceUsd: num(a.token_price_usd),
        change24hPct: num(chg.h24),
        volume24hUsd: num(vol.h24),
        txns24h:
          h24.buys !== undefined || h24.sells !== undefined
            ? { buys: num(h24.buys) ?? 0, sells: num(h24.sells) ?? 0 }
            : null,
        createdAt: str(a.pool_created_at),
      });
    }
    return out;
  }

  async tokenInfo(mint: string): Promise<SecurityInfo | null> {
    const data = (await this.getJson(
      `${this.prefix}/networks/solana/tokens/${mint}/info`,
    )) as { data?: { attributes?: Record<string, unknown> } };
    const a = data.data?.attributes;
    if (!a) return null;
    const holdersRaw = (a.holders as Record<string, unknown> | undefined) ?? null;
    const dist = (holdersRaw?.distribution_percentage as Record<string, unknown> | undefined) ?? null;
    const details = (a.gt_score_details as Record<string, unknown> | undefined) ?? null;
    const det: Record<string, number> | null = details
      ? Object.fromEntries(
          Object.entries(details)
            .map(([k, v]) => [k, num(v)] as const)
            .filter(([, v]) => v !== null) as [string, number][],
        )
      : null;
    return {
      gtScore: num(a.gt_score),
      gtScoreDetails: det,
      gtVerified: typeof a.gt_verified === "boolean" ? a.gt_verified : null,
      mintAuthority: str(a.mint_authority),
      freezeAuthority: str(a.freeze_authority),
      isHoneypot: str(a.is_honeypot),
      developerHoldingPct: num(a.developer_holding_percentage),
      holders: holdersRaw
        ? {
            count: num(holdersRaw.count),
            top10Pct: dist ? num(dist.top_10) : null,
            top11_20Pct: dist ? num(dist["11_20"]) : null,
            top21_40Pct: dist ? num(dist["21_40"]) : null,
            restPct: dist ? num(dist.rest) : null,
            lastUpdated: str(holdersRaw.last_updated),
          }
        : null,
    };
  }

  /** Top holders — requires an API key (401 keyless). Returns null when
   *  the endpoint refuses or returns an unexpected shape, so the card
   *  falls back to the /info distribution summary. Never throws: this
   *  is optional enrichment and must not kill the whole research card. */
  async topHolders(mint: string): Promise<TopHolder[] | null> {
    try {
      const data = await this.getJson(
        `${this.prefix}/networks/solana/tokens/${mint}/top_holders`,
      );
      return parseTopHolders(data);
    } catch {
      return null;
    }
  }
}

/**
 * Normalize a top_holders response into TopHolder[].
 * Real shape (docs.coingecko.com, verified 2 Dec 2026):
 *   { data: { id, type: "top_holder",
 *             attributes: { last_updated_at, holders: [
 *               { rank, address, percentage: "31.0041", ... } ] } } }
 * The phase-1 code wrongly assumed data.data was an array of
 * { attributes: { address, percentage } } — that guess was never
 * live-tested (keyless calls 401'd), and with a real key the call
 * succeeded but threw "(data.data ?? []).map is not a function",
 * killing the whole research card. Returns null on any unexpected
 * shape; the caller falls back to the /info distribution summary.
 */
export function parseTopHolders(data: unknown): TopHolder[] | null {
  const root = (data as { data?: unknown } | null)?.data;
  const holders = Array.isArray(root)
    ? root
    : (root as { attributes?: { holders?: unknown } } | null)?.attributes
        ?.holders;
  if (!Array.isArray(holders)) return null;
  return holders.map((h) => {
    const item = (h as { attributes?: Record<string, unknown> } | null)
      ?.attributes as Record<string, unknown> | undefined;
    const a = item ?? (h as Record<string, unknown>);
    return {
      address: str(a?.address) ?? "",
      pct: num(a?.percentage),
    };
  });
}

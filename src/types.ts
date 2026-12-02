// Shared types for Tail Scout.

export interface TokenPrice {
  usd: number | null;
  change24hPct: number | null;
  marketCapUsd: number | null;
  volume24hUsd: number | null;
}

export interface PoolSummary {
  address: string;
  name: string;
  dex: string | null;
  reserveUsd: number | null;
  priceUsd: number | null;
  change24hPct: number | null;
  volume24hUsd: number | null;
  txns24h: { buys: number; sells: number } | null;
  createdAt: string | null;
}

export interface HolderDistribution {
  count: number | null;
  top10Pct: number | null;
  top11_20Pct: number | null;
  top21_40Pct: number | null;
  restPct: number | null;
  lastUpdated: string | null;
}

export interface SecurityInfo {
  gtScore: number | null;
  gtScoreDetails: Record<string, number> | null;
  gtVerified: boolean | null;
  mintAuthority: string | null; // "yes" | "no" | null
  freezeAuthority: string | null;
  isHoneypot: string | null; // "yes" | "no" | "unknown" | null
  developerHoldingPct: number | null;
  holders: HolderDistribution | null;
}

export interface TokenOverview {
  address: string;
  name: string | null;
  symbol: string | null;
  decimals: number | null;
  priceUsd: number | null;
  fdvUsd: number | null;
  marketCapUsd: number | null;
  totalReserveUsd: number | null;
  volume24hUsd: number | null;
  coingeckoCoinId: string | null;
  websites: string[];
  twitterHandle: string | null;
  telegramHandle: string | null;
  description: string | null;
}

export interface TopHolder {
  address: string;
  pct: number | null;
}

/** One researched token, fully normalized. Nulls are honest: the source
 *  had no data (common for brand-new long-tail tokens). */
export interface ResearchResult {
  query: string;
  mint: string;
  symbol: string | null;
  name: string | null;
  price: TokenPrice | null;
  overview: TokenOverview | null;
  pools: PoolSummary[];
  security: SecurityInfo | null;
  topHolders: TopHolder[] | null; // null = endpoint unavailable (needs API key)
  resolvedVia: "mint" | "coingecko-search" | "dexscreener-search";
  provider: "coingecko-pro" | "coingecko-demo" | "geckoterminal";
  /** endpoint (path) behind each section, for the card's source citations */
  sources: Record<string, string>;
  fetchedAt: string;
}

export class RateLimitedError extends Error {
  retryAfterSec: number | null;
  constructor(retryAfterSec: number | null = null) {
    super("CoinGecko/GeckoTerminal rate limit hit (429)");
    this.name = "RateLimitedError";
    this.retryAfterSec = retryAfterSec;
  }
}

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`Not found: ${what}`);
    this.name = "NotFoundError";
  }
}

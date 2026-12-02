/**
 * Template research card (phase 1 — no LLM). Every figure comes from the
 * API response or is shown as "n/a". The card cites the endpoint behind
 * each section, per the track's "every number traceable to data" rule.
 * Output is Telegram HTML (parse_mode: HTML).
 */
import { ResearchResult } from "./types";

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function fmtUsd(v: number | null): string {
  if (v === null) return "n/a";
  if (v === 0) return "$0";
  if (v < 0.01) return `$${v.toExponential(2)}`;
  if (v < 1) return `$${v.toFixed(4)}`;
  if (v < 1_000) return `$${v.toFixed(2)}`;
  if (v < 1_000_000) return `$${(v / 1_000).toFixed(1)}K`;
  if (v < 1_000_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  return `$${(v / 1_000_000_000).toFixed(2)}B`;
}

export function fmtPct(v: number | null): string {
  if (v === null) return "n/a";
  const sign = v > 0 ? "+" : "";
  return `${sign}${v.toFixed(2)}%`;
}

export function fmtNum(v: number | null): string {
  if (v === null) return "n/a";
  return Math.round(v).toLocaleString("en-US");
}

/** Price with sane significant figures (API returns full-precision strings). */
export function fmtPrice(v: number | null): string {
  if (v === null) return "n/a";
  if (v === 0) return "$0";
  if (v >= 1) return `$${v.toFixed(2)}`;
  if (v >= 0.01) return `$${v.toFixed(4)}`;
  return `$${Number(v.toPrecision(4))}`;
}

export function shortMint(mint: string): string {
  return mint.length > 12 ? `${mint.slice(0, 6)}…${mint.slice(-4)}` : mint;
}

export type Verdict = "lower" | "mixed" | "high" | "unknown";

/** Rule-based risk read — a heuristic, never financial advice. */
export function verdict(r: ResearchResult): Verdict {
  const s = r.security;
  if (!s) return "unknown";
  const score = s.gtScore;
  const mintLive = s.mintAuthority === "yes";
  const freezeLive = s.freezeAuthority === "yes";
  if (mintLive || freezeLive || s.isHoneypot === "yes") return "high";
  if (score !== null && score >= 60) return "lower";
  if (score !== null && score >= 30) return "mixed";
  if (score !== null) return "high";
  return "unknown";
}

const VERDICT_TEXT: Record<Verdict, string> = {
  lower: "Lower risk — no major red flags found in the data.",
  mixed: "Mixed signals — some caution warranted.",
  high: "High risk — red flags or very thin data.",
  unknown: "Unknown — not enough data to judge.",
};

export function formatCard(r: ResearchResult): string {
  const o = r.overview;
  const price = r.price ?? null;
  const priceUsd = price?.usd ?? o?.priceUsd ?? null;
  const chg24 = price?.change24hPct ?? null;
  const mcap = price?.marketCapUsd ?? o?.marketCapUsd ?? null;
  const fdv = o?.fdvUsd ?? null;
  const vol24 = price?.volume24hUsd ?? o?.volume24hUsd ?? null;
  const liq = r.pools[0]?.reserveUsd ?? o?.totalReserveUsd ?? null;
  const v = verdict(r);
  const lines: string[] = [];

  lines.push(
    `<b>${esc(r.name ?? "Unknown token")} (${esc(r.symbol ?? "?")})</b>`,
  );
  lines.push(`<code>${esc(shortMint(r.mint))}</code>`);
  lines.push("");
  lines.push(
    `Price: <b>${fmtPrice(priceUsd)}</b>  24h: <b>${fmtPct(chg24)}</b>`,
  );
  lines.push(`Market cap: ${fmtUsd(mcap)}  •  FDV: ${fmtUsd(fdv)}`);
  lines.push(`24h volume: ${fmtUsd(vol24)}  •  Top-pool liquidity: ${fmtUsd(liq)}`);
  lines.push("");

  if (r.pools.length > 0) {
    lines.push("<b>Top pools</b>");
    for (const p of r.pools) {
      lines.push(
        `• ${esc(p.name || "pool")} — liq ${fmtUsd(p.reserveUsd)}, 24h ${fmtPct(p.change24hPct)}` +
          (p.txns24h ? `, ${fmtNum(p.txns24h.buys + p.txns24h.sells)} txns/24h` : ""),
      );
    }
    lines.push("");
  }

  const s = r.security;
  if (s) {
    lines.push("<b>Security</b>");
    lines.push(
      `GT score: ${s.gtScore !== null ? s.gtScore.toFixed(1) : "n/a"} / 100` +
        (s.gtVerified ? "  •  GT verified ✓" : ""),
    );
    lines.push(
      `Mint authority: ${s.mintAuthority === "no" ? "revoked ✓" : s.mintAuthority === "yes" ? "LIVE ⚠" : "n/a"}` +
        `  •  Freeze authority: ${s.freezeAuthority === "no" ? "revoked ✓" : s.freezeAuthority === "yes" ? "LIVE ⚠" : "n/a"}`,
    );
    lines.push(
      `Honeypot: ${s.isHoneypot ?? "n/a"}` +
        `  •  Dev holding: ${s.developerHoldingPct !== null ? `${s.developerHoldingPct.toFixed(2)}%` : "n/a"}`,
    );
    if (s.holders) {
      lines.push(
        `Holders: ${fmtNum(s.holders.count)}  •  Top 10 hold ${s.holders.top10Pct !== null ? `${s.holders.top10Pct.toFixed(1)}%` : "n/a"}`,
      );
    } else {
      lines.push("Holders: n/a");
    }
    lines.push("");
  }

  lines.push(`<b>Read:</b> ${VERDICT_TEXT[v]}`);
  lines.push(`<i>DYOR — this is data, not financial advice.</i>`);
  lines.push("");
  lines.push(
    `Sources: price <code>${esc(r.sources.price)}</code>; overview <code>${esc(r.sources.overview)}</code>; ` +
      `pools <code>${esc(r.sources.pools)}</code>; security <code>${esc(r.sources.security)}</code>.`,
  );
  lines.push(`Data by CoinGecko API${r.provider === "geckoterminal" ? " (via GeckoTerminal, keyless)" : ""}.`);
  return lines.join("\n");
}

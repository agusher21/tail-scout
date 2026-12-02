/**
 * Tail Scout Telegram bot (grammY).
 * Commands: /start, /help, /research <mint address | symbol>.
 * A bare mint address sent as a message is also treated as a research
 * request.
 * Phase 2: LLM memo on every research card (SandBase DeepSeek, template
 * fallback — the memo never blocks the card), /watch /watchlist
 * /unwatch, /paper buy|sell|portfolio (virtual $10,000, no real funds),
 * /alert above|below (checked when a token is researched, one-shot).
 */
import { Bot, Context } from "grammy";
import { addAlert, checkAlerts, listAlerts, removeAlert } from "./alerts";
import { draftMemo, memoSection } from "./memo";
import { buyPaper, getPaper, sellPaper } from "./paper";
import { CoinGeckoClient } from "./coingecko";
import { formatCard, fmtNum, fmtPrice, fmtUsd, shortMint } from "./card";
import { isMintAddress, resolveQuery, researchToken } from "./research";
import { getStore, Store } from "./store";
import { NotFoundError, RateLimitedError } from "./types";
import { addWatch, listWatches, removeWatch } from "./watchlist";

const HELP = [
  "Tail Scout — research any Solana token in seconds.",
  "",
  "Research:",
  "  /research BONK",
  "  /research DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  "  (or just paste a mint address)",
  "",
  "Watchlist:",
  "  /watch BONK  •  /watchlist  •  /unwatch BONK",
  "",
  "Paper trading (virtual $10,000 — no real funds):",
  "  /paper buy BONK 100  •  /paper sell BONK 50",
  "  /paper sell BONK all  •  /paper portfolio",
  "",
  "Price alerts (checked when a token is researched):",
  "  /alert BONK above 0.000003  •  /alerts  •  /unalert BONK",
  "",
  "Every number on the card cites the CoinGecko endpoint it came from.",
  "Data by CoinGecko API. DYOR — not financial advice.",
].join("\n");

function parseUsd(raw: string): number | null {
  const v = parseFloat(raw.replace(/[$,]/g, ""));
  return Number.isFinite(v) && v > 0 ? v : null;
}

export function createBot(env: NodeJS.ProcessEnv = process.env): Bot {
  const token = (env.TELEGRAM_BOT_TOKEN || "").trim();
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  const client = new CoinGeckoClient(env);
  const store = getStore(env);
  const bot = new Bot(token);

  bot.command("start", (ctx) => ctx.reply(HELP));
  bot.command("help", (ctx) => ctx.reply(HELP));

  bot.command("research", async (ctx) => {
    const query = ctx.match?.trim();
    if (!query) {
      await ctx.reply("Send a mint address or a symbol: /research BONK");
      return;
    }
    await runResearch(ctx, client, store, query);
  });

  // Bare mint address as a message -> research it.
  // NOTE: this handler sits BEFORE the /watch, /paper and /alert
  // commands in the middleware chain, so it MUST call next() for any
  // text it does not handle — otherwise those commands never run
  // (found by the demo recorder, 2 Dec 2026: /watch, /watchlist,
  // /paper and /alert got no reply at all until this was fixed).
  bot.on("message:text", async (ctx, next) => {
    const text = ctx.message.text.trim();
    if (text.startsWith("/")) return next(); // a command: let its handler run
    if (isMintAddress(text)) {
      await runResearch(ctx, client, store, text);
      return;
    }
    await next();
  });

  bot.command("watch", async (ctx) => {
    const query = ctx.match?.trim();
    if (!query) {
      await ctx.reply("Usage: /watch BONK  (or a mint address)");
      return;
    }
    const resolved = await resolveOrReply(ctx, client, query);
    if (!resolved) return;
    try {
      const res = await addWatch(
        store,
        ctx.chat.id,
        resolved.mint,
        resolved.symbol,
        resolved.name,
      );
      if (res === "exists") {
        await ctx.reply(
          `${resolved.symbol ?? resolved.name ?? "That token"} is already on your watchlist.`,
        );
      } else if (res === "full") {
        await ctx.reply("Your watchlist is full (20 tokens). /unwatch one first.");
      } else {
        await ctx.reply(
          `👀 Watching ${resolved.symbol ?? resolved.name ?? shortMint(resolved.mint)} (${shortMint(resolved.mint)}). /watchlist to see all.`,
        );
      }
    } catch {
      await ctx.reply("Watchlist storage is unavailable right now — try again in a minute.");
    }
  });

  bot.command("watchlist", async (ctx) => {
    try {
      const list = await listWatches(store, ctx.chat.id);
      if (list.length === 0) {
        await ctx.reply("Your watchlist is empty. Add one with /watch BONK.");
        return;
      }
      const lines: string[] = ["<b>Your watchlist</b>"];
      const prices = await Promise.all(
        list.map(async (w) => {
          try {
            const p = await client.tokenPrice(w.mint);
            return p?.usd ?? null;
          } catch {
            return null;
          }
        }),
      );
      list.forEach((w, i) => {
        lines.push(
          `• ${w.symbol ?? w.name ?? shortMint(w.mint)} — ${fmtPrice(prices[i])}  <code>${shortMint(w.mint)}</code>`,
        );
      });
      lines.push("\n/research a token to refresh its card. /unwatch SYMBOL to remove.");
      await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
    } catch {
      await ctx.reply("Watchlist storage is unavailable right now — try again in a minute.");
    }
  });

  bot.command("unwatch", async (ctx) => {
    const query = ctx.match?.trim();
    if (!query) {
      await ctx.reply("Usage: /unwatch BONK  (or a mint address)");
      return;
    }
    const resolved = await resolveOrReply(ctx, client, query);
    if (!resolved) return;
    try {
      const removed = await removeWatch(store, ctx.chat.id, resolved.mint);
      await ctx.reply(
        removed
          ? `Removed ${resolved.symbol ?? resolved.name ?? shortMint(resolved.mint)} from your watchlist.`
          : `${resolved.symbol ?? resolved.name ?? "That token"} is not on your watchlist.`,
      );
    } catch {
      await ctx.reply("Watchlist storage is unavailable right now — try again in a minute.");
    }
  });

  bot.command("paper", async (ctx) => {
    const parts = (ctx.match ?? "").trim().split(/\s+/).filter(Boolean);
    const sub = (parts[0] ?? "").toLowerCase();
    try {
      if (sub === "buy" && parts.length >= 3) {
        const usd = parseUsd(parts[parts.length - 1]);
        const query = parts.slice(1, -1).join(" ");
        if (!usd || !query) {
          await ctx.reply("Usage: /paper buy BONK 100");
          return;
        }
        const resolved = await resolveOrReply(ctx, client, query);
        if (!resolved) return;
        const price = await currentPrice(client, resolved.mint);
        if (price === null) {
          await ctx.reply("No live price for this token right now — try again in a minute.");
          return;
        }
        const fill = await buyPaper(
          store,
          ctx.chat.id,
          resolved.mint,
          resolved.symbol,
          resolved.name,
          usd,
          price,
        );
        await ctx.reply(
          `📈 Paper buy: $${usd.toFixed(2)} of ${resolved.symbol ?? resolved.name ?? shortMint(resolved.mint)} @ ${fmtPrice(price)} → ${fmtNum(fill.qty)} tokens.\nPaper cash left: $${fill.state.cash.toFixed(2)} (virtual — no real funds).`,
        );
      } else if (sub === "sell" && parts.length >= 3) {
        const last = parts[parts.length - 1].toLowerCase();
        const query = parts.slice(1, -1).join(" ");
        const usd = last === "all" ? null : parseUsd(last);
        if ((usd === null && last !== "all") || !query) {
          await ctx.reply("Usage: /paper sell BONK 50  or  /paper sell BONK all");
          return;
        }
        const resolved = await resolveOrReply(ctx, client, query);
        if (!resolved) return;
        const price = await currentPrice(client, resolved.mint);
        if (price === null) {
          await ctx.reply("No live price for this token right now — try again in a minute.");
          return;
        }
        const fill = await sellPaper(store, ctx.chat.id, resolved.mint, usd, price);
        const pnl = fill.realizedPnl;
        await ctx.reply(
          `📉 Paper sell: ${fmtNum(fill.qty)} ${resolved.symbol ?? ""} @ ${fmtPrice(price)} → $${fill.proceeds.toFixed(2)} (realized PnL ${pnl >= 0 ? "+" : ""}$${pnl.toFixed(2)}).\nPaper cash: $${fill.state.cash.toFixed(2)} (virtual — no real funds).`,
        );
      } else if (sub === "portfolio") {
        const state = await getPaper(store, ctx.chat.id);
        const mints = Object.keys(state.positions);
        if (mints.length === 0) {
          await ctx.reply(
            `📊 Paper portfolio (virtual)\nCash: $${state.cash.toFixed(2)}\nNo positions yet. Try /paper buy BONK 100.\nRealized PnL: $${state.realizedPnl.toFixed(2)}`,
          );
          return;
        }
        const prices = await Promise.all(
          mints.map(async (mint) => {
            try {
              return await currentPrice(client, mint);
            } catch {
              return null;
            }
          }),
        );
        const lines: string[] = ["<b>📊 Paper portfolio</b> (virtual)"];
        let positionsValue = 0;
        let unrealized = 0;
        mints.forEach((mint, i) => {
          const pos = state.positions[mint];
          const price = prices[i];
          const value = price !== null ? pos.qty * price : null;
          const upnl = value !== null ? (price! - pos.avgCost) * pos.qty : null;
          if (value !== null) positionsValue += value;
          if (upnl !== null) unrealized += upnl;
          lines.push(
            `• ${pos.symbol ?? pos.name ?? shortMint(mint)} — ${fmtNum(pos.qty)} @ avg ${fmtPrice(pos.avgCost)} → ${value !== null ? fmtUsd(value) : "n/a"}` +
              (upnl !== null ? ` (${upnl >= 0 ? "+" : ""}$${upnl.toFixed(2)})` : ""),
          );
        });
        const total = state.cash + positionsValue;
        lines.push(`\nCash: $${state.cash.toFixed(2)}  •  Positions: $${positionsValue.toFixed(2)}`);
        lines.push(`Total value: $${total.toFixed(2)}  •  Unrealized PnL: ${unrealized >= 0 ? "+" : ""}$${unrealized.toFixed(2)}`);
        lines.push(`Realized PnL: ${state.realizedPnl >= 0 ? "+" : ""}$${state.realizedPnl.toFixed(2)}`);
        await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
      } else {
        await ctx.reply(
          "Paper trading (virtual $10,000 — no real funds):\n/paper buy BONK 100\n/paper sell BONK 50  •  /paper sell BONK all\n/paper portfolio",
        );
      }
    } catch (err) {
      await ctx.reply((err as Error).message || "Paper trade failed — try again in a minute.");
    }
  });

  bot.command("alert", async (ctx) => {
    const parts = (ctx.match ?? "").trim().split(/\s+/).filter(Boolean);
    if (parts.length < 3) {
      await ctx.reply("Usage: /alert BONK above 0.000003  (or below)");
      return;
    }
    const price = parseUsd(parts[parts.length - 1]);
    const direction = parts[parts.length - 2].toLowerCase();
    const query = parts.slice(0, -2).join(" ");
    if (!price || (direction !== "above" && direction !== "below") || !query) {
      await ctx.reply("Usage: /alert BONK above 0.000003  (or below)");
      return;
    }
    const resolved = await resolveOrReply(ctx, client, query);
    if (!resolved) return;
    try {
      const res = await addAlert(
        store,
        ctx.chat.id,
        resolved.mint,
        resolved.symbol,
        direction,
        price,
      );
      if (res === "full") {
        await ctx.reply("You already have 10 alerts. /unalert one first.");
        return;
      }
      await ctx.reply(
        `🔔 Alert set: ${resolved.symbol ?? resolved.name ?? shortMint(resolved.mint)} ${direction} $${price}. It fires once, the next time the token is researched. /alerts to list.`,
      );
    } catch {
      await ctx.reply("Alert storage is unavailable right now — try again in a minute.");
    }
  });

  bot.command("alerts", async (ctx) => {
    try {
      const list = await listAlerts(store, ctx.chat.id);
      if (list.length === 0) {
        await ctx.reply("No alerts set. Try /alert BONK above 0.000003.");
        return;
      }
      const lines = ["<b>Your alerts</b> (one-shot, checked on research)"];
      for (const a of list) {
        lines.push(
          `• ${a.symbol ?? shortMint(a.mint)} ${a.direction} $${a.price}  <code>${a.id}</code>`,
        );
      }
      lines.push("\n/unalert SYMBOL (or the id) to remove.");
      await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
    } catch {
      await ctx.reply("Alert storage is unavailable right now — try again in a minute.");
    }
  });

  bot.command("unalert", async (ctx) => {
    const arg = (ctx.match ?? "").trim();
    if (!arg) {
      await ctx.reply("Usage: /unalert BONK  (or an alert id from /alerts)");
      return;
    }
    try {
      const list = await listAlerts(store, ctx.chat.id);
      const byId = list.find((a) => a.id === arg);
      if (byId) {
        await removeAlert(store, ctx.chat.id, byId.id);
        await ctx.reply(`Removed alert: ${byId.symbol ?? shortMint(byId.mint)} ${byId.direction} $${byId.price}.`);
        return;
      }
      const bySymbol = list.filter(
        (a) => (a.symbol ?? "").toLowerCase() === arg.toLowerCase(),
      );
      if (bySymbol.length === 0) {
        // Maybe the user gave a mint address.
        const resolved = await resolveOrReply(ctx, client, arg);
        if (!resolved) return;
        const byMint = list.filter((a) => a.mint === resolved.mint);
        for (const a of byMint) await removeAlert(store, ctx.chat.id, a.id);
        await ctx.reply(
          byMint.length > 0
            ? `Removed ${byMint.length} alert(s) for ${resolved.symbol ?? shortMint(resolved.mint)}.`
            : `No alerts for ${resolved.symbol ?? shortMint(resolved.mint)}.`,
        );
        return;
      }
      for (const a of bySymbol) await removeAlert(store, ctx.chat.id, a.id);
      await ctx.reply(`Removed ${bySymbol.length} alert(s) for ${arg.toUpperCase()}.`);
    } catch {
      await ctx.reply("Alert storage is unavailable right now — try again in a minute.");
    }
  });

  return bot;
}

/** Resolve a symbol/mint; on failure reply the error and return null. */
async function resolveOrReply(
  ctx: Context,
  client: CoinGeckoClient,
  query: string,
): Promise<{ mint: string; symbol: string | null; name: string | null } | null> {
  try {
    return await resolveQuery(client, query);
  } catch (err) {
    const msg =
      err instanceof RateLimitedError
        ? "Rate limited by the data provider — try again in a minute."
        : err instanceof NotFoundError
          ? `Token not found for "${query}". Check the mint address or symbol and try again.`
          : `Could not resolve "${query}": ${(err as Error).message}`;
    await ctx.reply(msg);
    return null;
  }
}

/** Current USD price, preferring the token_price endpoint. */
async function currentPrice(
  client: CoinGeckoClient,
  mint: string,
): Promise<number | null> {
  try {
    const p = await client.tokenPrice(mint);
    if (p?.usd !== null && p?.usd !== undefined) return p.usd;
  } catch {
    // fall through to the overview price
  }
  try {
    const o = await client.tokenOverview(mint);
    return o?.priceUsd ?? null;
  } catch {
    return null;
  }
}

async function runResearch(
  ctx: Context,
  client: CoinGeckoClient,
  store: Store,
  query: string,
): Promise<void> {
  if (!ctx.chat) return;
  const chatId = ctx.chat.id;
  const status = await ctx.reply(`Researching ${query}…`);
  try {
    const result = await researchToken(client, query);
    // The template card is the immediate deliverable: it goes out as
    // soon as the research lands and NEVER waits for the memo.
    const card = formatCard(result);
    await ctx.api.editMessageText(
      chatId,
      status.message_id,
      card,
      { parse_mode: "HTML", link_preview_options: { is_disabled: true } },
    );
    // Price alerts fire once, on fresh research data.
    const priceUsd = result.price?.usd ?? result.overview?.priceUsd ?? null;
    if (priceUsd !== null) {
      try {
        const fired = await checkAlerts(store, chatId, result.mint, priceUsd);
        for (const a of fired) {
          await ctx.api
            .sendMessage(
              chatId,
              `🔔 Alert: ${a.symbol ?? result.symbol ?? shortMint(result.mint)} crossed ${a.direction} $${a.price} — now ${fmtPrice(priceUsd)}.`,
            )
            .catch(() => undefined);
        }
      } catch {
        // Alerts are best-effort; never break the research reply.
      }
    }
    // Memo is a bonus follow-up message: the model takes ~11s (measured
    // 2 Dec 2026), so it arrives after the card. This runs inside the
    // background task (waitUntil), not the webhook response. Any failure
    // degrades to no second message — the card is already delivered.
    const memo = await draftMemo(result);
    if (memo) {
      await ctx.api
        .sendMessage(chatId, memoSection(memo), {
          parse_mode: "HTML",
          link_preview_options: { is_disabled: true },
        })
        .catch(() => undefined);
    }
  } catch (err) {
    const msg =
      err instanceof RateLimitedError
        ? "Rate limited by the data provider — try again in a minute."
        : err instanceof NotFoundError
          ? `Token not found for "${query}". Check the mint address or symbol and try again.`
          : `Research failed: ${(err as Error).message}`;
    await ctx.api
      .editMessageText(chatId, status.message_id, msg)
      .catch(() => ctx.reply(msg));
  }
}

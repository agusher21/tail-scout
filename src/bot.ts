/**
 * Tail Scout Telegram bot (grammY).
 * Commands: /start, /help, /research <mint address | symbol>.
 * A bare mint address sent as a message is also treated as a research
 * request. Phase 1: template card only (no LLM yet).
 */
import { Bot, Context } from "grammy";
import { formatCard } from "./card";
import { CoinGeckoClient } from "./coingecko";
import { isMintAddress, researchToken } from "./research";
import { NotFoundError, RateLimitedError } from "./types";

const HELP = [
  "Tail Scout — research any Solana token in seconds.",
  "",
  "Send a mint address or a symbol:",
  "  /research BONK",
  "  /research DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263",
  "",
  "Every number on the card cites the CoinGecko endpoint it came from.",
  "Data by CoinGecko API. DYOR — not financial advice.",
].join("\n");

export function createBot(env: NodeJS.ProcessEnv = process.env): Bot {
  const token = (env.TELEGRAM_BOT_TOKEN || "").trim();
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  const client = new CoinGeckoClient(env);
  const bot = new Bot(token);

  bot.command("start", (ctx) => ctx.reply(HELP));
  bot.command("help", (ctx) => ctx.reply(HELP));

  bot.command("research", async (ctx) => {
    const query = ctx.match?.trim();
    if (!query) {
      await ctx.reply("Send a mint address or a symbol: /research BONK");
      return;
    }
    await runResearch(ctx, client, query);
  });

  // Bare mint address as a message -> research it.
  bot.on("message:text", async (ctx) => {
    const text = ctx.message.text.trim();
    if (text.startsWith("/")) return; // unknown command, ignore
    if (isMintAddress(text)) {
      await runResearch(ctx, client, text);
    }
  });

  return bot;
}

async function runResearch(
  ctx: Context,
  client: CoinGeckoClient,
  query: string,
): Promise<void> {
  if (!ctx.chat) return;
  const chatId = ctx.chat.id;
  const status = await ctx.reply(`Researching ${query}…`);
  try {
    const result = await researchToken(client, query);
    const card = formatCard(result);
    await ctx.api.editMessageText(
      chatId,
      status.message_id,
      card,
      { parse_mode: "HTML", link_preview_options: { is_disabled: true } },
    );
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

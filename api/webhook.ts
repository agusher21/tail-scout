/**
 * Vercel serverless webhook entry for the Telegram bot.
 * POST /api/webhook <- Telegram. The bot is created lazily so a deploy
 * without TELEGRAM_BOT_TOKEN still responds (503 JSON) instead of
 * crashing at import time. Research runs synchronously inside the
 * webhook: the keyless data path typically answers in 1-4s, inside
 * Vercel Hobby's 10s function cap. (Async ack + send is a phase-2
 * hardening once the LLM memo layer lands.)
 */
import type { VercelRequest, VercelResponse } from "./vercel-types";
import { webhookCallback } from "grammy";
import { createBot } from "../src/bot";

let handler: ((req: VercelRequest, res: VercelResponse) => Promise<void>) | null =
  null;

export default async function (req: VercelRequest, res: VercelResponse) {
  if (!process.env.TELEGRAM_BOT_TOKEN) {
    res.status(503).json({
      ok: false,
      error: "bot not configured: TELEGRAM_BOT_TOKEN is not set",
    });
    return;
  }
  if (!handler) {
    const bot = createBot(process.env);
    handler = webhookCallback(bot, "std/http") as unknown as (
      req: VercelRequest,
      res: VercelResponse,
    ) => Promise<void>;
  }
  await handler(req, res);
}

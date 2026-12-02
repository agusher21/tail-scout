/**
 * Vercel serverless webhook entry for the Telegram bot.
 * POST /api/webhook <- Telegram. The bot is created lazily so a deploy
 * without TELEGRAM_BOT_TOKEN still responds (503 JSON) instead of
 * crashing at import time.
 *
 * Async ack + send (fixed 2 Dec 2026): the handler answers Telegram
 * with 200 IMMEDIATELY and runs the update in the background via
 * Vercel's `waitUntil`, so the function stays alive after the response.
 * The user-visible flow is: "Researching…" -> card as a normal message
 * (research takes 1-4s) -> Scout memo as a FOLLOW-UP message when the
 * LLM finishes (~11s later). The template card never waits for the
 * memo; a failed memo means no second message, never a broken card.
 *
 * Why not grammY's webhookCallback: it awaits bot.handleUpdate inside
 * the response (with its own 10s timeout), so the memo's ~11s model
 * latency could never fit — its 5s AbortController cap killed every
 * memo with AbortError (measured 2 Dec 2026: ~11.1s / ~11.7s per call).
 * Calling bot.handleUpdate directly (no webhook-reply envelope) sends
 * every reply through the normal Bot API instead of the webhook
 * response, which is exactly what the background task needs.
 * NOTE: handleUpdate does NOT init the bot — bot.init() (getMe) is
 * done once, lazily, inside the background task, so even a cold start
 * still answers 200 fast.
 *
 * Duration: the background work needs ~15s worst case (research 1-4s
 * + memo ~11s + overhead). vercel.json sets maxDuration 60 as a
 * safety rail; Vercel's own docs (functions/limitations, 2026-08-24)
 * give Hobby 300s default AND maximum with Fluid compute, so 60 is
 * comfortably inside the platform ceiling under either reading.
 *
 * No secret-token check is configured (setWebhook was called without
 * secret_token) — same as before this change.
 */
import type { VercelRequest, VercelResponse } from "./vercel-types";
import { waitUntil } from "@vercel/functions";
import type { Update } from "@grammyjs/types";
import type { Bot } from "grammy";
import { createBot } from "../src/bot";

/** Lazily-initialized bot (init = getMe network call, done once). */
let botPromise: Promise<Bot> | null = null;

function getBot(): Promise<Bot> {
  if (!botPromise) {
    botPromise = (async () => {
      const bot = createBot(process.env);
      await bot.init();
      return bot;
    })();
    // A failed init must not poison later updates — retry next time.
    botPromise.catch(() => {
      botPromise = null;
    });
  }
  return botPromise;
}

/** Minimal raw-stream shape, for the fallback when req.body is empty. */
interface StreamReq {
  on(event: "data", listener: (chunk: Buffer) => void): StreamReq;
  on(event: "end", listener: () => void): StreamReq;
  on(event: "error", listener: (err: Error) => void): StreamReq;
}

function readBody(req: VercelRequest): Promise<Update> {
  const parsed = req.body;
  if (parsed && typeof parsed === "object") return Promise.resolve(parsed as Update);
  if (typeof parsed === "string" && parsed.length > 0) {
    return Promise.resolve(JSON.parse(parsed) as Update);
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    (req as unknown as StreamReq)
      .on("data", (chunk) => chunks.push(chunk))
      .on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf-8")) as Update);
        } catch (err) {
          reject(err);
        }
      })
      .on("error", reject);
  });
}

export default async function (req: VercelRequest, res: VercelResponse) {
  if (!process.env.TELEGRAM_BOT_TOKEN) {
    res.status(503).json({
      ok: false,
      error: "bot not configured: TELEGRAM_BOT_TOKEN is not set",
    });
    return;
  }
  let update: Update;
  try {
    update = await readBody(req);
  } catch {
    res.status(400).json({ ok: false, error: "invalid update body" });
    return;
  }
  const work = getBot()
    .then((bot) => bot.handleUpdate(update))
    .catch((err) => {
      console.error(
        "[webhook] background update failed:",
        err instanceof Error ? err.message : String(err),
      );
    });
  // Answer Telegram immediately; waitUntil keeps the function alive
  // until the background work settles (up to maxDuration).
  waitUntil(work);
  res.status(200).end();
}

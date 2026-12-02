/**
 * Vercel serverless webhook entry for the Telegram bot.
 * POST /api/webhook <- Telegram. The bot is created lazily so a deploy
 * without TELEGRAM_BOT_TOKEN still responds (503 JSON) instead of
 * crashing at import time. Research runs synchronously inside the
 * webhook: the keyless data path typically answers in 1-4s, inside
 * Vercel Hobby's 10s function cap. (Async ack + send is a phase-2
 * hardening once the LLM memo layer lands.)
 *
 * Adapter note (fixed 2 Dec 2026): grammY's "std/http" adapter needs a
 * web-standard Request (req.json(), req.headers.get()). A Vercel Node
 * function receives (req, res) where req.headers is a plain object and
 * the JSON body is already parsed into req.body, so "std/http" crashed
 * every update with "req.headers.get is not a function" (HTTP 500).
 * This file passes grammY a custom adapter that reads the update from
 * req.body when Vercel parsed it, else from the raw stream, and answers
 * through res. The stock "http" adapter is NOT used: it reads the
 * stream, which Vercel already consumed to build req.body.
 */
import type { VercelRequest, VercelResponse } from "./vercel-types";
import { webhookCallback } from "grammy";
import type { Update } from "@grammyjs/types";
import { createBot } from "../src/bot";

let handler: ((req: VercelRequest, res: VercelResponse) => Promise<void>) | null =
  null;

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

function vercelAdapter(req: VercelRequest, res: VercelResponse) {
  const secretHeader = req.headers?.["x-telegram-bot-api-secret-token"];
  return {
    update: readBody(req),
    header: Array.isArray(secretHeader) ? secretHeader[0] : secretHeader,
    end: () => res.status(200).end(),
    respond: (json: string) => {
      res.setHeader("Content-Type", "application/json");
      res.status(200).send(json);
    },
    unauthorized: () => res.status(401).send("Unauthorized"),
  };
}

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
    handler = webhookCallback(bot, vercelAdapter) as unknown as (
      req: VercelRequest,
      res: VercelResponse,
    ) => Promise<void>;
  }
  await handler(req, res);
}

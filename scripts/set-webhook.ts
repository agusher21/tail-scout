/**
 * Point Telegram at the deployed webhook.
 * Usage: TELEGRAM_BOT_TOKEN=... PUBLIC_URL=https://tail-scout.vercel.app npm run set-webhook
 * Verifies with getWebhookInfo afterwards.
 */
import "dotenv/config";

async function main() {
  const token = (process.env.TELEGRAM_BOT_TOKEN || "").trim();
  const url = (process.env.PUBLIC_URL || "").trim().replace(/\/$/, "");
  if (!token) throw new Error("TELEGRAM_BOT_TOKEN is not set");
  if (!url) throw new Error("PUBLIC_URL is not set");
  const webhook = `${url}/api/webhook`;
  const set = await fetch(
    `https://api.telegram.org/bot${token}/setWebhook`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ url: webhook, drop_pending_updates: true }),
    },
  ).then((r) => r.json());
  console.log("setWebhook:", JSON.stringify(set));
  const info = await fetch(
    `https://api.telegram.org/bot${token}/getWebhookInfo`,
  ).then((r) => r.json());
  console.log("getWebhookInfo:", JSON.stringify(info, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

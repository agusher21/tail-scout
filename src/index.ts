/**
 * Local dev entry: long-polling mode. Requires TELEGRAM_BOT_TOKEN.
 * Usage: cp .env.example .env, fill the token, then `npm run dev`.
 */
import "dotenv/config";
import { createBot } from "./bot";

async function main() {
  const bot = createBot(process.env);
  await bot.start({
    onStart: (info) => {
      console.log(`Tail Scout running as @${info.username} (long-polling)`);
    },
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

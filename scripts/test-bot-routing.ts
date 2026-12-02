/**
 * Regression test: commands registered AFTER the bare-mint
 * `message:text` handler must still run (2 Dec 2026: that handler
 * swallowed every command without calling next(), so /watch,
 * /watchlist, /paper and /alert silently got no reply in production
 * while /start and /research — registered before it — worked).
 *
 * Drives the real bot with synthetic updates and a transformer stub
 * that records outgoing messages instead of hitting api.telegram.org.
 * No real keys needed (dummy token; SandBase not involved).
 *
 * Usage: npm run test:routing
 */
import { createBot } from "../src/bot";

let failures = 0;
function check(name: string, cond: boolean, extra?: unknown) {
  if (cond) {
    console.log(`  ok: ${name}`);
  } else {
    failures++;
    console.error(`  FAIL: ${name}`, extra ?? "");
  }
}

async function main() {
  process.env.TELEGRAM_BOT_TOKEN = "dummy-token-for-test";
  const bot = createBot(process.env);
  (bot as unknown as Record<string, unknown>).botInfo = {
    id: 8560387776,
    is_bot: true,
    first_name: "Tail Scout",
    username: "tailscout_banzai_bot",
    can_join_groups: true,
    can_read_all_group_messages: false,
    supports_inline_queries: false,
  };

  // Fresh chat id per run: empty watchlist / paper / alerts.
  const chatId = 900000 + (Date.now() % 90000);
  const replies: string[] = [];
  let nextId = 0;
  bot.api.config.use(async (prev, method, payload, signal) => {
    if (method === "sendMessage" || method === "editMessageText") {
      const p = payload as { chat_id: number; message_id?: number; text: string };
      replies.push(p.text);
      return {
        ok: true,
        result: {
          message_id: method === "sendMessage" ? ++nextId : p.message_id,
          date: Math.floor(Date.now() / 1000),
          chat: { id: p.chat_id, type: "private" },
          text: p.text,
        },
        // Transformer returns are untyped per-method in grammY; the
        // shape above is the real Bot API envelope for these methods.
      } as never;
    }
    return prev(method, payload, signal);
  });

  let updateId = 2000;
  let msgId = 0;
  async function send(text: string) {
    const len = text.match(/^\/[a-z]+/)?.[0].length ?? 0;
    replies.length = 0;
    await bot.handleUpdate({
      update_id: ++updateId,
      message: {
        message_id: ++msgId,
        date: Math.floor(Date.now() / 1000),
        chat: { id: chatId, type: "private", first_name: "Test" },
        from: { id: chatId, is_bot: false, first_name: "Test" },
        text,
        ...(len > 0
          ? { entities: [{ offset: 0, length: len, type: "bot_command" }] }
          : {}),
      },
    } as never);
    return [...replies];
  }

  console.log("command routing (after the message:text handler)");
  const start = await send("/start");
  check("/start replies", start.some((t) => t.includes("Tail Scout")), start);

  const wl = await send("/watchlist");
  check("/watchlist replies (empty)", wl.some((t) => t.includes("watchlist is empty")), wl);

  const pf = await send("/paper portfolio");
  check("/paper portfolio replies (empty)", pf.some((t) => t.includes("Paper portfolio")), pf);

  const al = await send("/alerts");
  check("/alerts replies (empty)", al.some((t) => t.includes("No alerts set")), al);

  // Resolution failure still proves the /watch handler RAN (it replies
  // the error instead of going silent). Any reply counts here.
  const w = await send("/watch ZZZZZZNOTREALTOKEN");
  check(
    "/watch replies (unresolvable token)",
    w.length > 0 && /not found|Could not resolve|Rate limited/i.test(w.join(" ")),
    w,
  );

  const p = await send("/paper buy ZZZZZZNOTREALTOKEN 100");
  check(
    "/paper buy replies (unresolvable token)",
    p.length > 0 && /not found|Could not resolve|Rate limited/i.test(p.join(" ")),
    p,
  );

  const a = await send("/alert ZZZZZZNOTREALTOKEN above 1");
  check(
    "/alert replies (unresolvable token)",
    a.length > 0 && /not found|Could not resolve|Rate limited/i.test(a.join(" ")),
    a,
  );

  if (failures > 0) {
    console.error(`${failures} routing check(s) FAILED`);
    process.exit(1);
  }
  console.log("ALL ROUTING TESTS PASS");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

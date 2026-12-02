/**
 * Regression test: the webhook must answer Telegram FAST (200) while
 * the update is processed in the background (waitUntil).
 *
 * The old handler awaited bot.handleUpdate inside the response, so a
 * slow memo (~11s) could never fit the webhook path. This test invokes
 * the handler with a fake unhandled update and a dummy token and
 * asserts res.end() fires in under 1s — the background getMe call
 * fails (dummy token) and is caught + logged, which is expected.
 *
 * Usage: npm run test:webhook-fast
 */

async function main(): Promise<void> {
  process.env.TELEGRAM_BOT_TOKEN = "dummy-token-for-test";

  const { default: handler } = await import("../api/webhook");

  const fakeUpdate = {
    update_id: 999999003,
    message: {
      message_id: 1,
      date: 1796188800,
      chat: { id: 1, type: "private" },
      from: { id: 1, is_bot: false, first_name: "Test" },
      text: "hello",
    },
  };

  let endedAt = 0;
  let statusCode = 0;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json() {},
    send() {},
    setHeader() {},
    end() {
      endedAt = Date.now();
    },
  };

  const req = { body: fakeUpdate, headers: {} };

  const started = Date.now();
  await handler(req as never, res as never);
  const ms = endedAt - started;
  console.log(`handler answered ${statusCode} in ${ms}ms`);
  if (statusCode !== 200) {
    console.error("FAIL: expected HTTP 200");
    process.exit(1);
  }
  if (ms >= 1000) {
    console.error(`FAIL: answer took ${ms}ms, expected < 1000ms`);
    process.exit(1);
  }
  console.log("PASS: fast 200 while work continues in background");
  // Let the background attempt (getMe with the dummy token) settle so
  // its caught failure is visible in the output, then exit explicitly.
  await new Promise((r) => setTimeout(r, 3000));
  console.log("PASS");
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

/**
 * Test the research pipeline end to end (no Telegram needed).
 * Usage: npm run test:research [query ...]
 * Default: BONK (by mint) + GROKTIMUS (by mint) + BONK (by symbol).
 * Prints the exact card text the bot would send.
 */
import "dotenv/config";
import { formatCard } from "../src/card";
import { CoinGeckoClient } from "../src/coingecko";
import { researchToken } from "../src/research";

const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";
const GROKTIMUS = "8ngAPUKPjr9NMn6SoNeKfAg2KspBQYdLRo9Ka5jppump";

async function main() {
  const queries = process.argv.slice(2);
  const list = queries.length > 0 ? queries : [BONK, GROKTIMUS, "BONK"];
  const client = new CoinGeckoClient(process.env);
  console.log(`Provider: ${client.provider}`);
  for (const q of list) {
    console.log(`\n${"=".repeat(60)}\nQuery: ${q}`);
    try {
      const result = await researchToken(client, q);
      console.log(`Resolved: ${result.mint} via ${result.resolvedVia}`);
      console.log(formatCard(result));
    } catch (err) {
      console.error(`FAILED: ${(err as Error).message}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

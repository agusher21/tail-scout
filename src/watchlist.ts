/**
 * Watchlist (phase 2): per-chat list of tokens to keep an eye on.
 * Stored in the Store interface (Upstash Redis when configured, local
 * file fallback otherwise). Max 20 tokens per chat.
 */
import { Store } from "./store";

export interface WatchedToken {
  mint: string;
  symbol: string | null;
  name: string | null;
  addedAt: string;
}

export const MAX_WATCHES = 20;

function key(chatId: number | string): string {
  return `watch:${chatId}`;
}

export async function listWatches(
  store: Store,
  chatId: number | string,
): Promise<WatchedToken[]> {
  const raw = await store.get(key(chatId));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as WatchedToken[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Add a token. Returns "added" | "exists" | "full". */
export async function addWatch(
  store: Store,
  chatId: number | string,
  mint: string,
  symbol: string | null,
  name: string | null,
): Promise<"added" | "exists" | "full"> {
  const list = await listWatches(store, chatId);
  if (list.some((w) => w.mint === mint)) return "exists";
  if (list.length >= MAX_WATCHES) return "full";
  list.push({ mint, symbol, name, addedAt: new Date().toISOString() });
  await store.set(key(chatId), JSON.stringify(list));
  return "added";
}

/** Remove a token by mint. Returns true when something was removed. */
export async function removeWatch(
  store: Store,
  chatId: number | string,
  mint: string,
): Promise<boolean> {
  const list = await listWatches(store, chatId);
  const next = list.filter((w) => w.mint !== mint);
  if (next.length === list.length) return false;
  if (next.length === 0) await store.del(key(chatId));
  else await store.set(key(chatId), JSON.stringify(next));
  return true;
}

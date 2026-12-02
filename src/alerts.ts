/**
 * Price alerts (phase 2): one-shot alerts per chat.
 * `/alert <token> above|below <price>` — when the token is next
 * researched, the fresh price is checked and a crossed alert fires
 * once as a Telegram message, then is deleted. There is no background
 * poller on Vercel Hobby: alerts are checked on research (the moment
 * fresh data arrives) and listed with /alerts. Max 10 alerts per chat.
 */
import { Store } from "./store";

export type AlertDirection = "above" | "below";

export interface PriceAlert {
  id: string;
  mint: string;
  symbol: string | null;
  direction: AlertDirection;
  price: number;
  createdAt: string;
}

export const MAX_ALERTS = 10;

function key(chatId: number | string): string {
  return `alerts:${chatId}`;
}

export async function listAlerts(
  store: Store,
  chatId: number | string,
): Promise<PriceAlert[]> {
  const raw = await store.get(key(chatId));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as PriceAlert[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

/** Add an alert. Returns "added" | "full". */
export async function addAlert(
  store: Store,
  chatId: number | string,
  mint: string,
  symbol: string | null,
  direction: AlertDirection,
  price: number,
): Promise<"added" | "full"> {
  const list = await listAlerts(store, chatId);
  if (list.length >= MAX_ALERTS) return "full";
  list.push({
    id: `${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`,
    mint,
    symbol,
    direction,
    price,
    createdAt: new Date().toISOString(),
  });
  await store.set(key(chatId), JSON.stringify(list));
  return "added";
}

/** Remove by alert id. Returns true when something was removed. */
export async function removeAlert(
  store: Store,
  chatId: number | string,
  id: string,
): Promise<boolean> {
  const list = await listAlerts(store, chatId);
  const next = list.filter((a) => a.id !== id);
  if (next.length === list.length) return false;
  if (next.length === 0) await store.del(key(chatId));
  else await store.set(key(chatId), JSON.stringify(next));
  return true;
}

/**
 * Check a fresh price against this chat's alerts for one mint.
 * Fired alerts are one-shot: they are deleted and returned so the
 * caller can notify the user.
 */
export async function checkAlerts(
  store: Store,
  chatId: number | string,
  mint: string,
  price: number,
): Promise<PriceAlert[]> {
  const list = await listAlerts(store, chatId);
  const fired = list.filter(
    (a) =>
      a.mint === mint &&
      ((a.direction === "above" && price >= a.price) ||
        (a.direction === "below" && price <= a.price)),
  );
  if (fired.length === 0) return [];
  const remaining = list.filter((a) => !fired.includes(a));
  if (remaining.length === 0) await store.del(key(chatId));
  else await store.set(key(chatId), JSON.stringify(remaining));
  return fired;
}

/**
 * Paper trading (phase 2): a virtual $10,000 portfolio per chat.
 * PAPER ONLY — no real funds, no real wallet, no signing, no mainnet.
 * Prices come from the CoinGecko client (60s cache); the caller passes
 * the execution price in, so this module is pure arithmetic and fully
 * testable offline.
 */
import { Store } from "./store";

export const PAPER_START_CASH_USD = 10_000;

export interface PaperPosition {
  symbol: string | null;
  name: string | null;
  qty: number;
  avgCost: number; // USD per token at entry (volume-weighted)
}

export interface PaperState {
  cash: number;
  realizedPnl: number;
  positions: Record<string, PaperPosition>; // keyed by mint
}

export function emptyPaper(): PaperState {
  return { cash: PAPER_START_CASH_USD, realizedPnl: 0, positions: {} };
}

function key(chatId: number | string): string {
  return `paper:${chatId}`;
}

export async function getPaper(
  store: Store,
  chatId: number | string,
): Promise<PaperState> {
  const raw = await store.get(key(chatId));
  if (!raw) return emptyPaper();
  try {
    const parsed = JSON.parse(raw) as PaperState;
    if (
      typeof parsed.cash !== "number" ||
      typeof parsed.positions !== "object" ||
      parsed.positions === null
    ) {
      return emptyPaper();
    }
    return {
      cash: parsed.cash,
      realizedPnl: typeof parsed.realizedPnl === "number" ? parsed.realizedPnl : 0,
      positions: parsed.positions,
    };
  } catch {
    return emptyPaper();
  }
}

async function savePaper(
  store: Store,
  chatId: number | string,
  state: PaperState,
): Promise<void> {
  await store.set(key(chatId), JSON.stringify(state));
}

export interface PaperFill {
  state: PaperState;
  qty: number;
  price: number;
}

/** Buy `usd` worth at `price`. Throws on bad input / insufficient cash. */
export async function buyPaper(
  store: Store,
  chatId: number | string,
  mint: string,
  symbol: string | null,
  name: string | null,
  usd: number,
  price: number,
): Promise<PaperFill> {
  if (!Number.isFinite(usd) || usd <= 0) {
    throw new Error("Amount must be a positive number of USD.");
  }
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error("No live price for this token right now — try again in a minute.");
  }
  const state = await getPaper(store, chatId);
  if (usd > state.cash) {
    throw new Error(
      `Not enough paper cash: you have $${state.cash.toFixed(2)} (paper).`,
    );
  }
  const qty = usd / price;
  const pos = state.positions[mint];
  if (pos) {
    const totalQty = pos.qty + qty;
    pos.avgCost = (pos.avgCost * pos.qty + price * qty) / totalQty;
    pos.qty = totalQty;
    pos.symbol = symbol ?? pos.symbol;
    pos.name = name ?? pos.name;
  } else {
    state.positions[mint] = { symbol, name, qty, avgCost: price };
  }
  state.cash -= usd;
  await savePaper(store, chatId, state);
  return { state, qty, price };
}

/**
 * Sell `usd` worth at `price`, or the whole position when usd is null.
 * Returns the fill plus realized PnL on the sold part.
 */
export async function sellPaper(
  store: Store,
  chatId: number | string,
  mint: string,
  usd: number | null,
  price: number,
): Promise<PaperFill & { realizedPnl: number; proceeds: number }> {
  if (!Number.isFinite(price) || price <= 0) {
    throw new Error("No live price for this token right now — try again in a minute.");
  }
  const state = await getPaper(store, chatId);
  const pos = state.positions[mint];
  if (!pos || pos.qty <= 0) {
    throw new Error("You hold no paper position in this token.");
  }
  let qty: number;
  if (usd === null) {
    qty = pos.qty;
  } else {
    if (!Number.isFinite(usd) || usd <= 0) {
      throw new Error("Amount must be a positive number of USD, or 'all'.");
    }
    qty = usd / price;
    if (qty > pos.qty) {
      throw new Error(
        `You hold ${pos.qty.toFixed(4)} ${pos.symbol ?? ""} (about $${(pos.qty * price).toFixed(2)} at the current price).`,
      );
    }
  }
  const proceeds = qty * price;
  const realizedPnl = (price - pos.avgCost) * qty;
  pos.qty -= qty;
  if (pos.qty <= 1e-12) delete state.positions[mint];
  state.cash += proceeds;
  state.realizedPnl += realizedPnl;
  await savePaper(store, chatId, state);
  return { state, qty, price, realizedPnl, proceeds };
}

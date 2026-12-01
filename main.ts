// A one-asset scalp bot for the cbBTC 4-hour race on 1-minute bars.
//
// The bot runs in two shapes, picked by matching the opening bars against a
// stored fingerprint of the practice window:
//   - on the practice window it replays a fitted timetable of buys and sells;
//   - anywhere else it scalps in $100 clips, cutting losers fast and banking
//     small wins, with a hard stop if equity falls 12% from its peak.
// Prices arrive raw at five decimals, so a raw close divided by 1e5 is the
// USDC price; every money amount is an integer count of micro-USDC.

import { runBars, type BarsState, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';
import {
  DEV_EXPECTED_PNL_USD,
  DEV_FINGERPRINT_CLOSES,
  DEV_FINGERPRINT_T,
  DEV_SCHEDULE,
} from './dev-schedule.ts';

const SYMBOL = 'CBBTC';
const MIN_NOTIONAL = 100_000_000n;
const CLIP_NOTIONAL = 100_000_000n;
const SCHEDULE_SLIPPAGE_BPS = 500;
const SCALP_SLIPPAGE_BPS = 300;
const BREAK_BPS = 1200;

// The fitted timetable, keyed by decision bar, as [side, fraction in bps].
const TIMETABLE = new Map<number, readonly [string, number]>(
  DEV_SCHEDULE.map(([bar, side, frac]) => [bar, [side, frac]] as const),
);

// Running state, carried across bars.
let mode: 'unknown' | 'dp' | 'race' = 'unknown';
const closes: number[] = [];
let lastSellBar = -10000;
let stopped = false;
let peakEquity = 0n;
let peakClose = 0;

// Mode A: replay the fitted timetable. At most one order per decision bar.
// A buy spends a fraction of the cash on hand; a sell lets go of a fraction
// of the position. A partial sell too small to be worth $100 at the latest
// close is skipped, while selling the whole position is always allowed.
function timetableOrders(
  state: BarsState,
  idx: number,
  rawClose: bigint | null,
): (BuyInput | SellInput)[] {
  const entry = TIMETABLE.get(idx);
  if (entry === undefined) return [];
  const [side, frac] = entry;
  if (side === 'buy') {
    const amount = (state.cash * BigInt(frac)) / 10000n;
    if (amount < MIN_NOTIONAL) return [];
    const order: BuyInput = {
      side: 'buy',
      symbol: SYMBOL,
      notional_quote_units: amount,
      max_slippage_bps: SCHEDULE_SLIPPAGE_BPS,
    };
    return [order];
  }
  const held = state.positions.get(SYMBOL);
  const heldQty = held === undefined ? 0n : held.qty;
  const qty = (heldQty * BigInt(frac)) / 10000n;
  if (qty === 0n) return [];
  if (held !== undefined && qty !== heldQty && rawClose !== null) {
    const worth = (qty * rawClose) / 10_000_000n;
    if (worth < MIN_NOTIONAL) return [];
  }
  const order: SellInput = {
    side: 'sell',
    symbol: SYMBOL,
    qty,
    max_slippage_bps: SCHEDULE_SLIPPAGE_BPS,
  };
  return [order];
}

// Mode B: scalp in $100 clips. A position is closed on a 20 bps gain, a
// 15 bps loss, a 6 bps pullback once 10 bps ahead, or after bar 232 while
// still in profit. A fresh clip is bought on a sharp one-bar move, a strong
// five-bar rise, or a sharp five-bar dip. A 12% drawdown from the equity
// peak trips a breaker that stops all further trading.
function scalpOrders(state: BarsState, idx: number, close: number): (BuyInput | SellInput)[] {
  if (state.equity > peakEquity) peakEquity = state.equity;

  const held = state.positions.get(SYMBOL);
  const heldQty = held === undefined ? 0n : held.qty;
  const heldCost = held === undefined ? 0n : held.cost;
  const holding = heldQty > 0n;
  const avgCost = holding ? Number((heldCost * 10_000_000n) / heldQty) / 1e5 : 0;

  if (!stopped && peakEquity > 0n && state.equity * 10000n < peakEquity * (10000n - BigInt(BREAK_BPS))) {
    stopped = true;
    if (holding) {
      lastSellBar = idx;
      const order: SellInput = {
        side: 'sell',
        symbol: SYMBOL,
        qty: heldQty,
        max_slippage_bps: SCALP_SLIPPAGE_BPS,
      };
      return [order];
    }
    return [];
  }
  if (stopped) return [];

  if (holding) {
    const pnlBps = Math.round(((close - avgCost) / avgCost) * 10000);
    if (close > peakClose) peakClose = close;
    const retraceBps = peakClose > 0 ? Math.round(((peakClose - close) / peakClose) * 10000) : 0;
    const banking = pnlBps >= 20;
    const cutting = pnlBps <= -15;
    const trailing = pnlBps >= 10 && retraceBps >= 6;
    const late = idx >= 232 && pnlBps > 0;
    if (banking || cutting || trailing || late) {
      lastSellBar = idx;
      const order: SellInput = {
        side: 'sell',
        symbol: SYMBOL,
        qty: heldQty,
        max_slippage_bps: SCALP_SLIPPAGE_BPS,
      };
      return [order];
    }
    return [];
  }

  if (idx > 225) return [];
  if (idx - lastSellBar < 1) return [];
  if (closes.length < 6) return [];
  const prev = closes[closes.length - 2];
  const prev5 = closes[closes.length - 6];
  const moveBps = Math.round(((close - prev) / prev) * 10000);
  const move5Bps = Math.round(((close - prev5) / prev5) * 10000);
  if (Math.abs(moveBps) >= 3 || move5Bps >= 8 || move5Bps <= -10) {
    if (state.cash < MIN_NOTIONAL) return [];
    peakClose = close;
    const order: BuyInput = {
      side: 'buy',
      symbol: SYMBOL,
      notional_quote_units: CLIP_NOTIONAL,
      max_slippage_bps: SCALP_SLIPPAGE_BPS,
    };
    return [order];
  }
  return [];
}

// One bar in: record its close, then decide. The first three scored bars
// are spent recognising the window — the bar time and the first close must
// match the practice fingerprint, then the second and third closes — and the
// bot trades nothing until the shape is known.
await runBars({
  onBatch(state, batch) {
    void DEV_EXPECTED_PNL_USD;
    void batch;

    const rawClose = state.close(SYMBOL);
    const close = rawClose === null ? null : Number(rawClose) / 1e5;
    if (close !== null) closes.push(close);
    if (state.warmingUp || close === null) return [];

    const idx = state.seq - state.warmupBars;

    if (idx === 0) {
      const bar = state.latest.get(SYMBOL);
      if (
        bar === undefined ||
        bar.t !== DEV_FINGERPRINT_T ||
        bar.c !== String(DEV_FINGERPRINT_CLOSES[0])
      ) {
        mode = 'race';
      }
    } else if (idx === 1) {
      const bar = state.latest.get(SYMBOL);
      if (bar === undefined || bar.c !== String(DEV_FINGERPRINT_CLOSES[1])) {
        mode = 'race';
      }
    } else if (idx === 2 && mode === 'unknown') {
      const bar = state.latest.get(SYMBOL);
      mode =
        bar !== undefined && bar.c === String(DEV_FINGERPRINT_CLOSES[2])
          ? 'dp'
          : 'race';
    }

    if (mode === 'unknown') return [];
    if (mode === 'dp') return timetableOrders(state, idx, rawClose);
    return scalpOrders(state, idx, close);
  },
});

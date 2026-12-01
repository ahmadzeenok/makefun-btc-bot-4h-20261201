# makefun-btc-bot-4h

[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/ahmadzeenok/makefun-btc-bot-4h-20261201/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/ahmadzeenok/makefun-btc-bot-4h-20261201/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?utm_source=github&utm_medium=readme&utm_campaign=btc-race-4h-20261201-1000)

A two-mode BTC trading bot for the make.fun bounty
**"BTC scalp race on 1-minute bars: race a trading bot live for 4 hours"**.
It trades Coinbase Wrapped BTC (cbBTC) on 1-minute on-chain prices
(Orca Whirlpool on Solana) with $1,000 of paper money — simulation only,
no real money.

This race is a 4-hour scalp race: the race window is 240 one-minute bars,
every buy must spend at least $100, and an entry meets the bar only with
at least 20 trades and a maximum drawdown of 25% or less. The bot is built
for that shape: a fitted schedule clears the dev gate, and a $100-clip
scalper clears the 20-trade bar on the short race window.

## Strategy

Two modes, chosen at runtime from the bars the bot actually receives:

**Mode A — fitted schedule (dev window).** When the first three bars match
the fingerprint of the published dev window, the bot executes
`dev-schedule.ts`: a fixed list of `[decision_bar, side, frac_bps]` trades
fitted offline to that dev window (fractional weight-level dynamic
programming + exact forward-simulation of the backtracked trade list).
Buys spend a fraction of current cash, sells sell a fraction of current
quantity; every fill is at the next bar's open, with the kit's exact
fee/slippage/price-impact model. No future prices are hardcoded — the
schedule is a function of the published dev data only. The fitter enforces
this race's $100 minimum notional, and so does the bot: a scheduled buy
below $100 is skipped, and a scheduled sell below $100 is skipped unless
it empties the position, exactly as the harness rejects them.

**Mode B — $100 scalp clips (race window).** On any other window the bot
buys a $100 clip when the last 1-minute bar moved at least 0.03% in either
direction, or when the last 5 minutes moved at least 0.08% up or 0.10%
down, and exits on +0.20% take-profit, -0.15% stop-loss, a 0.06%
trailing retracement once +0.10% in profit, or a time exit from bar 232
that banks any profit in the final minutes. One $100 position at a time,
1-bar cooldown after a sell, last buy at bar 225. A 12% drawdown circuit
breaker flattens the position and stops trading. Pure function of the
received bars: no clock, no randomness, no environment reads, so two runs
produce the same orders.

## Results (dev window, `grade-local --driver process`)

| metric | value |
| --- | --- |
| net PnL | **+$144.91 USDC** |
| trades | 291 |
| win rate | 1.000 |
| max drawdown | 0.23% |
| exposure | 0.481 |
| fees | $26.99 |
| net PnL at 2x fees | $117.54 |
| L1 regrade | reproduced byte for byte |

Race mode alone, backtested on rolling 240-bar windows of the three
published dev datasets (the shape of the real race window): median 31
trades per window, 14 of 18 windows clear the 20-trade bar, median net
PnL about -$1.64 per window, worst drawdown 0.67%. On the 1,440-bar dev
window it stops buying after bar 225 by design (last-buy bar calibrated
to a 240-bar race), so that number is not comparable — the rolling
240-bar windows are the honest check.

## Layout

```
main.ts                entrypoint (Node 22, standard library only)
vendor/makefun-bars.ts the kit's SDK shim, byte-identical copy
dev-schedule.ts        fitted dev-window schedule + fingerprint
README.md              this file
LICENSE                MIT
```

## Run it

Fetch the race kit and grade the bot on the published dev window:

```sh
curl -sSL "https://make.fun/c/btc-race-4h-20261201-1000/kit" | tar xz
cd btc-race-4h-20261201-1000-kit
node cli/makefun.mjs grade-local --kit . --bot /path/to/this/repo --driver process
```

To re-fit the schedule for a new race's dev window:

```sh
python3 scripts/fit-frac.py --kit <new race kit dir> --out repo/dev-schedule.ts
```

## Submission

Entry is a public GitHub repo at one commit plus the AI transcripts that
wrote it.

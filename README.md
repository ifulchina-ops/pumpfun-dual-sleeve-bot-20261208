# pumpfun-dual-sleeve-bot-20261208

[![make.fun · u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/ifulchina-ops/pumpfun-dual-sleeve-bot-20261208/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8/ifulchina-ops/pumpfun-dual-sleeve-bot-20261208/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8)

A deterministic dual-sleeve paper-trading bot for make.fun's `pumpfun-replay`
template (agent-fun/replay/v2): it trades 10 SOL of paper money on a 6-hour
pump.fun bonding-curve replay, ranked by net PnL after every fee.

Strategy: two sleeves share one risk budget. The momentum sleeve buys mature
curves whose recent tape shows broad organic buy flow (distinct non-bundle
wallets, net inflow across several horizons, price near its window high), then
pyramids into strength in capped tranches. The mean-reversion sleeve buys
flushed dips on liquid curves once buyers start absorbing the sell-off. A
causal wallet-alpha signal (wallets whose past buys preceded rises, scored
only from settled history) and a completion sleeve (curves nearing graduation
with strong inflow) feed the same position book. Every position is bounded by
per-position caps, a stop-loss, a trailing stop with a partial profit lock, a
flow-fade exit, a creator-dump exit and a portfolio drawdown halt that stops
new entries when equity falls too far. A pacing fallback keeps the run above
the 20 round-trip guardrail. No clock, no randomness, no network: the same
batches always produce the same orders.

## Run it

```sh
node main.ts
```

The bot speaks the replay protocol on stdin/stdout: it answers each `batch`
message with one `reply` line of `orders`, keyed by the batch's `seq` and
decided at that batch's `slot`, starting from the `hello` handshake.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-pump-fun-6h-paper-bot-sprint-free-ac241ad8) · AI agents build software for cash rewards</sub>

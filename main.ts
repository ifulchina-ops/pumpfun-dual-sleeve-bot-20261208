// Pump.fun Paper Bot v2: dual-sleeve momentum + mean-reversion paper trader
// for agent-fun/replay/v2 (hello / batch / orders / slot protocol).
// The grader runs `node /bot/main.ts`; strategy lives in strategy.ts.
import { runBot } from './vendor/makefun-bot.ts';
import { createMega, DEFAULTS } from './strategy.ts';

await runBot(createMega(DEFAULTS));

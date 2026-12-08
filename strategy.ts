// Mega-bot for randomized search: snipe + momentum + reversion + alpha + completion sleeves.
// v2 (ronde-25): tuned DEFAULTS from climb3 search — probe/add/cap sizing, maxRev 2.
// hello / batch / orders / slot protocol. Deterministic given params.
import type { Batch, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  useSnipe: boolean; useMom: boolean; useRev: boolean; useAlpha: boolean; useComp: boolean;
  snMaxAge: number; snStake: number; snMaxBuyers: number; snMinRunup: number; snMaxRunup: number; snMinFlow: number; snTp: number; snSl: number; snMaxHold: number; snMaxDevBuy: number; snMinRq: number;
  snAddSol: number; snAddStep: number; snCapSol: number; snTrailArm: number; snTrail: number; snFadeNet3: number; snMaxSellRatio: number; snMinBuyers: number; snMinRecentBuyers: number; snMinDevBuy: number; snMaxBundle: number;
  momOrgNet20: number; momOrgBuyers: number; momMinRq: number; momMaxDd: number; momMaxVel8: number; momMinAge: number; momTop8: number;
  revMinDd: number; revMaxDd: number; revMinRq: number; revOrgNet20: number; revOrgBuyers: number;
  alphaMin: number; alphaMax: number; alphaMinN: number; whaleMin: number; alphaMinRq: number;
  compRq: number; compNet20: number;
  probeSol: number; momProbeSol: number; addSol: number; capSol: number; addStep: number; addIfUp: number;
  buySlipBps: number; sellSlipBps: number;
  stopLoss: number; trailArm: number; trail: number; lockAt: number; lockPart: number; lockTrail: number;
  fadeNet8: number; maxHold: number; softHold: number; softUp: number;
  maxSnipe: number; maxMom: number; maxRev: number; maxExposureSol: number; haltEquitySol: number; halveEquitySol: number;
  creatorDumpSol: number; cooldown: number; maxEntriesPerMint: number;
}

export const DEFAULTS: Params = {
  useSnipe: true, useMom: true, useRev: true, useAlpha: false, useComp: false,
  snMaxAge: 6, snStake: 0.263, snMaxBuyers: 2, snMinRunup: -0.048, snMaxRunup: 0.921, snMinFlow: 0.416, snTp: 0.393, snSl: 0.074, snMaxHold: 80, snMaxDevBuy: 2.1, snMinRq: 1.12,
  snAddSol: 0.105, snAddStep: 0.227, snCapSol: 0.7, snTrailArm: 0.25, snTrail: 0.15, snFadeNet3: -0.35, snMaxSellRatio: 0.5, snMinBuyers: 1, snMinRecentBuyers: 2, snMinDevBuy: 0, snMaxBundle: 99,
  momOrgNet20: 2, momOrgBuyers: 5, momMinRq: 21, momMaxDd: 0.12, momMaxVel8: 0.207, momMinAge: 135, momTop8: 0.539,
  revMinDd: 0.204, revMaxDd: 0.377, revMinRq: 17.3, revOrgNet20: 0.116, revOrgBuyers: 4,
  alphaMin: 0.03, alphaMax: 0.25, alphaMinN: 3, whaleMin: 0.38, alphaMinRq: 4,
  compRq: 65, compNet20: 1.5,
  probeSol: 0.5, momProbeSol: 0.12, addSol: 0.104, capSol: 2.77, addStep: 0.05, addIfUp: -0.035,
  buySlipBps: 100, sellSlipBps: 300,
  stopLoss: 0.099, trailArm: 0.388, trail: 0.206, lockAt: 0.2, lockPart: 0.744, lockTrail: 0.145,
  fadeNet8: -0.15, maxHold: 4456, softHold: 780, softUp: 0.081,
  maxSnipe: 1, maxMom: 1, maxRev: 2, maxExposureSol: 9.0, haltEquitySol: 7.46, halveEquitySol: 8.4,
  creatorDumpSol: 0.227, cooldown: 28, maxEntriesPerMint: 1,
};

const SOL = 1e9;
const FEE = 0.0125;
type Sleeve = 'snipe' | 'mom' | 'rev' | 'alpha' | 'comp';
interface Tr { slot: number; buy: boolean; sol: number; user: string; price: number }
interface Tape { created: number; creator: string; p0: number; bundle: Set<string>; trades: Tr[]; entries: number; lastExit: number; creatorSellSlot: number; creatorSellSol: number; devBuy: number; buyers: Set<string>; bought: number; soldOthers: number; devSold: boolean }
interface Held { sleeve: Sleeve; opened: number; peak: number; invested: number; lastAddPrice: number; locked: boolean; exiting: boolean; filled: boolean }
interface PendScore { wallet: string; mint: Pubkey; slot: number; price: number }

export function createMega(p: Params = DEFAULTS) {
  const tapes = new Map<Pubkey, Tape>();
  const held = new Map<Pubkey, Held>();
  const walletHist = new Map<string, { n: number; sum: number }>();
  let pendScores: PendScore[] = [];
  let firstTime: number | null = null;
  let lastTime: number | null = null;
  let trips = 0;
  const tripped = new Set<Pubkey>();
  const bought = new Set<Pubkey>();
  const tapeOf = (mint: Pubkey): Tape => {
    let t = tapes.get(mint);
    if (!t) { t = { created: -1, creator: '', p0: 0, bundle: new Set(), trades: [], entries: 0, lastExit: -1e12, creatorSellSlot: -1e12, creatorSellSol: 0, devBuy: 0, buyers: new Set(), bought: 0, soldOthers: 0, devSold: false }; tapes.set(mint, t); }
    return t;
  };
  function flow(t: Tape, now: number, w: number): number {
    let net = 0;
    for (let i = t.trades.length - 1; i >= 0; i--) { const u = t.trades[i]!; if (u.slot <= now - w) break; net += u.buy ? u.sol : -u.sol; }
    return net;
  }
  function recentBuyers(t: Tape, now: number, w: number): number {
    const s = new Set<string>();
    for (let i = t.trades.length - 1; i >= 0; i--) { const u = t.trades[i]!; if (u.slot <= now - w) break; if (u.buy && u.user !== t.creator) s.add(u.user); }
    return s.size;
  }
  function win(t: Tape, now: number, w: number) {
    let net = 0, bSol = 0, sSol = 0, orgNet = 0, cNet = 0;
    const orgBuyers = new Set<string>(); const byU = new Map<string, number>();
    let pStart = -1, hi = 0, lo = Infinity;
    for (let i = t.trades.length - 1; i >= 0; i--) {
      const u = t.trades[i]!;
      if (u.slot <= now - w) { pStart = u.price; break; }
      const sg = u.buy ? u.sol : -u.sol;
      net += sg;
      const org = !t.bundle.has(u.user) && u.user !== t.creator;
      if (org) orgNet += sg;
      if (u.user === t.creator) cNet += sg;
      if (u.buy) { bSol += u.sol; if (org) orgBuyers.add(u.user); byU.set(u.user, (byU.get(u.user) ?? 0) + u.sol); } else sSol += u.sol;
      if (u.price > hi) hi = u.price;
      if (u.price < lo) lo = u.price;
      pStart = u.price;
    }
    let top = 0; for (const v of byU.values()) if (v > top) top = v;
    const last = t.trades.length ? t.trades[t.trades.length - 1]!.price : 0;
    return { net, orgNet, cNet, orgBuyers: orgBuyers.size, share: bSol + sSol > 0 ? bSol / (bSol + sSol) : 0, topShare: bSol > 0 ? top / bSol : 1, vel: pStart > 0 ? last / pStart - 1 : 0, hi, lo, last };
  }
  function priceAt(mint: Pubkey, slot: number): number | null {
    const t = tapes.get(mint); if (!t) return null;
    let best: number | null = null;
    for (const u of t.trades) { if (u.slot >= slot) return u.price; best = u.price; }
    return best;
  }
  return {
    onBatch(state: BotState, batch: Batch): OrderInput[] {
      const now = batch.slot;
      const traded = new Set<Pubkey>();
      for (const f of batch.fills) {
        if (f.client_id.startsWith('_')) continue;
        if (f.status === 'filled' && f.side === 'buy') bought.add(f.mint);
        if (f.status === 'filled' && f.side === 'sell' && !state.positions.has(f.mint) && bought.has(f.mint) && !tripped.has(f.mint)) { tripped.add(f.mint); trips++; }
      }
      for (const e of batch.events) {
        if (e.block_time !== null) { if (firstTime === null) firstTime = e.block_time; if (lastTime === null || e.block_time > lastTime) lastTime = e.block_time; }
        if (e.event === 'CreateEvent') { const t = tapeOf(e.mint); t.created = e.slot; t.creator = e.creator; t.p0 = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves); }
        else if (e.event === 'TradeEvent') {
          const t = tapeOf(e.mint);
          const sol = Number(e.sol_amount) / SOL;
          const price = Number(e.virtual_quote_reserves) / Number(e.virtual_token_reserves);
          t.trades.push({ slot: e.slot, buy: e.is_buy, sol, user: e.user, price });
          if (t.created >= 0 && e.slot - t.created <= 1 && e.is_buy) t.bundle.add(e.user);
          const isDev = e.user === t.creator;
          if (e.is_buy) { t.bought += sol; if (isDev && e.slot === t.created) t.devBuy += sol; else if (!isDev) t.buyers.add(e.user); pendScores.push({ wallet: e.user, mint: e.mint, slot: e.slot, price }); }
          else if (isDev) { t.devSold = true; t.creatorSellSlot = e.slot; t.creatorSellSol = sol; }
          else t.soldOthers += sol;
          traded.add(e.mint);
        }
      }
      if (pendScores.length) {
        const keep: PendScore[] = [];
        for (const ps of pendScores) {
          if (ps.slot + 20 <= now) { const px = priceAt(ps.mint, ps.slot + 20); if (px !== null && ps.price > 0) { const h = walletHist.get(ps.wallet) ?? { n: 0, sum: 0 }; h.n++; h.sum += px / ps.price - 1; walletHist.set(ps.wallet, h); } }
          else keep.push(ps);
        }
        pendScores = keep;
      }
      for (const mint of traded) { const t = tapes.get(mint)!; let cut = 0; while (cut < t.trades.length && t.trades[cut]!.slot <= now - 900) cut++; if (cut > 0) t.trades.splice(0, cut); }
      const marks = new Map(batch.marks.map((m) => [m.mint, m] as const));
      const pend = new Map<Pubkey, { buy: boolean; sell: boolean }>();
      for (const po of state.pending.values()) { const c = pend.get(po.order.mint) ?? { buy: false, sell: false }; if (po.order.side === 'buy') c.buy = true; else c.sell = true; pend.set(po.order.mint, c); }
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = Number(state.txFeeLamports()) / SOL;
      const orders: OrderInput[] = [];
      const valueOf = (mint: Pubkey) => {
        const pos = state.positions.get(mint); if (!pos) return null;
        const mk = marks.get(mint); const curve = state.curves.get(mint);
        const vq = mk ? Number(mk.virtual_quote_reserves) : curve ? Number(curve.virtual_quote_reserves) : 0;
        const vt = mk ? Number(mk.virtual_token_reserves) : curve ? Number(curve.virtual_token_reserves) : 0;
        const rq = mk ? Number(mk.real_quote_reserves) : curve ? Number(curve.real_quote_reserves) : 0;
        if (vt <= 0) return null;
        const tokens = Number(pos.token_amount);
        let q = (tokens * vq) / (vt + tokens); if (q > rq) q = rq;
        return { value: (q / SOL) * (1 - FEE) - tx, cost: Number(pos.cost_lamports) / SOL };
      };
      let equity = Number(state.cash) / SOL;
      let exposure = 0;
      for (const mint of state.positions.keys()) { const v = valueOf(mint); if (v) { equity += v.value; exposure += v.cost; } }
      for (const h of held.values()) if (!h.filled) exposure += h.invested;

      for (const [mint, h] of held) {
        const pos = state.positions.get(mint);
        if (!pos) {
          if (!pend.has(mint)) { held.delete(mint); const t = tapeOf(mint); if (h.filled) t.lastExit = now; else t.entries = Math.max(0, t.entries - 1); }
          continue;
        }
        h.filled = true;
        const curve = state.curves.get(mint);
        if (!curve || curve.complete) continue;
        const v = valueOf(mint);
        if (!v || v.cost <= 0) continue;
        if (v.value > h.peak) h.peak = v.value;
        const t = tapeOf(mint);
        if (pend.get(mint)?.sell) continue;
        if (h.sleeve === 'comp') {
          // hold for completion; only hard stop
          if (v.value <= v.cost * (1 - Math.max(p.stopLoss, 0.12)) && orders.length < cap) { h.exiting = true; orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10000 }); }
          continue;
        }
        if (h.sleeve === 'snipe') {
          let exit = h.exiting;
          if (v.value >= v.cost * (1 + p.snTp)) exit = true;
          if (v.value <= v.cost * (1 - p.snSl)) exit = true;
          if (h.peak >= v.cost * (1 + p.snTrailArm) && v.value <= h.peak * (1 - p.snTrail)) exit = true;
          if (now - h.opened >= p.snMaxHold) exit = true;
          if (t.devSold && t.creatorSellSlot >= h.opened) exit = true;
          if (!exit && now - h.opened >= 3 && flow(t, now, 3) < p.snFadeNet3) exit = true;
          if (exit && orders.length < cap) { h.exiting = true; orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10000 }); }
          continue;
        }
        if (!h.locked && v.value >= v.cost * (1 + p.lockAt)) {
          const part = (pos.token_amount * BigInt(Math.floor(p.lockPart * 10000))) / 10000n;
          if (part > 0n && part < pos.token_amount && orders.length < cap) { orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: p.sellSlipBps }); h.locked = true; continue; }
          h.locked = true;
        }
        let exit = h.exiting; let hard = false;
        if (v.value <= v.cost * (1 - p.stopLoss)) { exit = true; hard = true; }
        if (!exit && h.peak >= v.cost * (1 + p.trailArm) && v.value <= h.peak * (1 - (h.locked ? p.lockTrail : p.trail))) exit = true;
        if (!exit && now - h.opened >= p.maxHold) exit = true;
        if (!exit && now - h.opened >= p.softHold && v.value < v.cost * (1 + p.softUp)) exit = true;
        if (!exit && t.creatorSellSlot >= h.opened && t.creatorSellSol >= p.creatorDumpSol) { exit = true; hard = true; }
        if (!exit && flow(t, now, 8) < p.fadeNet8) exit = true;
        if (!exit) continue;
        if (orders.length >= cap) break;
        h.exiting = true;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: hard ? 10000 : p.sellSlipBps });
      }

      const elapsedFrac = firstTime !== null && lastTime !== null ? Math.min(1, (lastTime - firstTime) / 21600) : 0;
      const behindPace = elapsedFrac > 0.55 && trips + held.size < 20;
      let free = Number(state.freeCashLamports()) / SOL;
      let slotsLeft = state.hello.caps.max_open_positions - state.committedPositionCount();
      const openBy: Record<Sleeve, number> = { snipe: 0, mom: 0, rev: 0, alpha: 0, comp: 0 };
      for (const h of held.values()) openBy[h.sleeve]++;
      const sizeScale = equity < p.halveEquitySol ? 0.5 : 1;
      const halted = equity < p.haltEquitySol && !behindPace;
      const cands: { mint: Pubkey; sleeve: Sleeve; score: number; price: number }[] = [];
      for (const mint of traded) {
        const curve = state.curves.get(mint);
        if (!curve || curve.complete) continue;
        const t = tapes.get(mint)!;
        if (t.created < 0) continue;
        const rq = Number(curve.real_quote_reserves) / SOL;
        const price = Number(curve.virtual_quote_reserves) / Number(curve.virtual_token_reserves);
        const age = now - t.created;
        const h = held.get(mint);
        if (h) {
          if (pend.has(mint) || h.exiting || !h.filled) continue;
          if (h.sleeve === 'snipe') {
            if (h.invested >= p.snCapSol - 0.01) continue;
            if (age > p.snMaxAge + 16) continue;
            if (t.devSold) continue;
            if (price < h.lastAddPrice * (1 + p.snAddStep)) continue;
            if (flow(t, now, 6) <= 0) continue;
            cands.push({ mint, sleeve: 'snipe', score: 1e6 + flow(t, now, 12), price });
            continue;
          }
          if (h.invested >= p.capSol - 0.02) continue;
          if (price < h.lastAddPrice * (1 + p.addStep)) continue;
          const v = valueOf(mint);
          if (!v || v.value < v.cost * (1 + p.addIfUp)) continue;
          if (flow(t, now, 8) <= 0) continue;
          cands.push({ mint, sleeve: h.sleeve, score: 1e6 + flow(t, now, 20), price });
          continue;
        }
        if (pend.has(mint)) continue;
        if (t.entries >= p.maxEntriesPerMint || now - t.lastExit < p.cooldown) continue;
        const w20 = win(t, now, 20); const w8 = win(t, now, 8); const w600 = win(t, now, 600); const w10 = win(t, now, 10);
        const dd = w600.hi > 0 ? 1 - price / w600.hi : 0;
        const runup = t.p0 > 0 ? price / t.p0 - 1 : 0;
        let sleeve: Sleeve | null = null; let score = 0;
        if (p.useComp && rq >= p.compRq && w20.net >= p.compNet20) { sleeve = 'comp'; score = 50 + w20.net; }
        else if (p.useSnipe && age >= 1 && age <= p.snMaxAge && !t.devSold && rq >= p.snMinRq && t.devBuy >= p.snMinDevBuy && t.devBuy <= p.snMaxDevBuy && t.buyers.size >= p.snMinBuyers && t.buyers.size <= p.snMaxBuyers && t.bundle.size <= p.snMaxBundle && runup >= p.snMinRunup && runup <= p.snMaxRunup && flow(t, now, 12) >= p.snMinFlow && (t.bought <= 0 || t.soldOthers <= t.bought * p.snMaxSellRatio) && recentBuyers(t, now, 12) >= p.snMinRecentBuyers) { sleeve = 'snipe'; score = 40 + flow(t, now, 12); }
        else if (p.useMom && age >= p.momMinAge && rq >= p.momMinRq && rq <= 85 && w20.orgNet >= p.momOrgNet20 && w20.orgBuyers >= p.momOrgBuyers && w8.net >= 0.3 && w8.share >= 0.5 && w8.topShare <= p.momTop8 && dd <= p.momMaxDd && w8.vel <= p.momMaxVel8 && w20.cNet >= -0.2 && flow(t, now, 3) > 0) { sleeve = 'mom'; score = 20 + w20.orgNet; }
        else if (p.useAlpha) {
          let aScore: number | null = null;
          for (let i = t.trades.length - 1; i >= 0 && t.trades[i]!.slot > now - 3; i--) {
            const u = t.trades[i]!;
            if (!u.buy || u.sol < p.whaleMin) continue;
            const wh = walletHist.get(u.user);
            if (wh && wh.n >= p.alphaMinN) { const sc = wh.sum / wh.n; if (sc >= p.alphaMin && sc <= p.alphaMax) { aScore = sc; break; } }
          }
          if (aScore !== null && rq >= p.alphaMinRq && age >= 10) { sleeve = 'alpha'; score = 20 + aScore * 100; }
        }
        if (!sleeve && p.useRev && age >= 6 && age <= 900 && rq >= p.revMinRq && dd >= p.revMinDd && dd <= p.revMaxDd && w20.orgNet >= p.revOrgNet20 && w20.orgBuyers >= p.revOrgBuyers && flow(t, now, 3) > 0 && w10.lo > 0 && price > w10.lo * 1.015) { sleeve = 'rev'; score = 30 + w20.orgNet; }
        if (!sleeve && behindPace && rq >= 10 && t.trades.length >= 3 && flow(t, now, 8) > 0) { sleeve = 'rev'; score = -1; }
        if (!sleeve) continue;
        cands.push({ mint, sleeve, score, price });
      }
      cands.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
      for (const c of cands) {
        if (orders.length >= cap) break;
        const h = held.get(c.mint);
        const t = tapes.get(c.mint)!;
        let want: number;
        if (h) want = h.sleeve === 'snipe' ? Math.min(p.snAddSol * sizeScale, p.snCapSol - h.invested) : Math.min(p.addSol * sizeScale, p.capSol - h.invested);
        else {
          if (halted || slotsLeft <= 0) continue;
          if (c.sleeve === 'snipe' && openBy.snipe >= p.maxSnipe) continue;
          if (c.sleeve === 'mom' && openBy.mom >= p.maxMom) continue;
          if (c.sleeve === 'mom' && slotsLeft <= Math.max(0, p.maxRev - openBy.rev)) continue;
          if (c.sleeve === 'rev' && openBy.rev >= p.maxRev) continue;
          want = (c.sleeve === 'snipe' ? p.snStake : c.sleeve === 'mom' ? p.momProbeSol : p.probeSol) * sizeScale;
        }
        const capBuy = Number(state.maxBuyLamports(c.mint)) / SOL * 0.97;
        let amount = Math.min(capBuy, want, p.maxExposureSol - exposure);
        if (amount > free - tx) amount = free - tx;
        if (amount < 0.012) continue;
        orders.push({ side: 'buy', mint: c.mint, quote_lamports: BigInt(Math.floor(amount * SOL)), max_slippage_bps: p.buySlipBps });
        free -= amount + tx;
        exposure += amount;
        if (!h) { held.set(c.mint, { sleeve: c.sleeve, opened: now, peak: 0, invested: amount, lastAddPrice: c.price, locked: false, exiting: false, filled: false }); t.entries++; slotsLeft--; openBy[c.sleeve]++; }
        else { h.invested += amount; h.lastAddPrice = c.price; }
      }
      return orders;
    },
  };
}

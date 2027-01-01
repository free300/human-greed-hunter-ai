// Autonomous risk planner. Pure functions: auditable, deterministic, no wallet access.
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(Number(v)) ? Number(v) : lo));
const n = v => Number.isFinite(Number(v)) ? Number(v) : 0;

/**
 * Build a bounded trade plan from a candidate and portfolio constraints.
 * riskPct is the maximum planned loss as a percentage of portfolio equity,
 * not a promise that execution gaps/slippage cannot exceed it.
 */
export function buildTradePlan({
  equityUsd, priceUsd, liquidityUsd, atrPct = 5, score = 0,
  maxRiskPct = 0.5, maxPositionPct = 5, maxLiquidityParticipationPct = 1,
  minNotionalUsd = 2, maxStopPct = 15
} = {}) {
  const equity = n(equityUsd), price = n(priceUsd), liquidity = n(liquidityUsd);
  if (equity <= 0 || price <= 0 || liquidity <= 0) return { ok: false, reason: "INVALID_PORTFOLIO_OR_MARKET_DATA" };
  if (n(score) < 76) return { ok: false, reason: "SIGNAL_SCORE_BELOW_THRESHOLD" };
  const riskPct = clamp(maxRiskPct, 0.1, 1);
  const stopPct = clamp(Math.max(6, n(atrPct) * 2), 6, clamp(maxStopPct, 6, 20));
  const riskBudgetUsd = equity * riskPct / 100;
  const byRisk = riskBudgetUsd / (stopPct / 100);
  const byEquity = equity * clamp(maxPositionPct, 1, 10) / 100;
  const byLiquidity = liquidity * clamp(maxLiquidityParticipationPct, 0.1, 1) / 100;
  const notionalUsd = Math.min(byRisk, byEquity, byLiquidity);
  if (notionalUsd < n(minNotionalUsd)) return { ok: false, reason: "POSITION_BELOW_MINIMUM_SIZE" };
  const stopPrice = price * (1 - stopPct / 100);
  const riskUsd = notionalUsd * stopPct / 100;
  return {
    ok: true, side: "BUY", entryPrice: price, notionalUsd: Number(notionalUsd.toFixed(4)),
    quantity: notionalUsd / price, riskBudgetUsd: Number(riskBudgetUsd.toFixed(4)),
    estimatedRiskUsd: Number(riskUsd.toFixed(4)), stopPct, stopPrice,
    takeProfit1: price * (1 + stopPct / 100),
    takeProfit2: price * (1 + stopPct * 2 / 100),
    takeProfit1SellPct: 50, takeProfit2SellPct: 25,
    trailingActivationPrice: price * (1 + stopPct / 100),
    trailingDrawdownPct: clamp(stopPct * 0.55, 3, 8),
    maxHoldingMinutes: 240,
    safeguards: ["NO_ADD_TO_LOSING_POSITION", "NO_ENTRY_WITH_STALE_QUOTE", "EXIT_IF_SECURITY_TURNS_UNSAFE", "DAILY_LOSS_CIRCUIT_BREAKER"]
  };
}

/** Decide an exit from observed position state; caller must validate fresh executable quotes. */
export function evaluateExit({ entryPrice, currentPrice, highWaterPrice, stopPrice, tp1Done = false, tp2Done = false, securitySafe = true, ageMinutes = 0, maxHoldingMinutes = 240, trailingDrawdownPct = 5 } = {}) {
  const entry = n(entryPrice), price = n(currentPrice), high = Math.max(n(highWaterPrice), price);
  if (!securitySafe) return { action: "SELL_ALL", reason: "SECURITY_BREACH" };
  if (entry <= 0 || price <= 0) return { action: "HOLD", reason: "INVALID_PRICE_DATA" };
  if (price <= n(stopPrice)) return { action: "SELL_ALL", reason: "STOP_LOSS" };
  const r = (price / entry) - 1;
  const stopDistance = n(stopPrice) > 0 ? (entry - n(stopPrice)) / entry : 0.06;
  if (!tp1Done && r >= stopDistance) return { action: "SELL_PARTIAL", sellPct: 50, reason: "TAKE_PROFIT_1" };
  if (tp1Done && !tp2Done && r >= stopDistance * 2) return { action: "SELL_PARTIAL", sellPct: 25, reason: "TAKE_PROFIT_2" };
  if (tp1Done) {
    const drawdown = (high - price) / high;
    if (drawdown >= clamp(trailingDrawdownPct, 1, 20) / 100) return { action: "SELL_ALL", reason: "TRAILING_STOP" };
  }
  if (n(ageMinutes) >= n(maxHoldingMinutes)) return { action: "SELL_ALL", reason: "TIME_STOP" };
  return { action: "HOLD", reason: "POSITION_WITHIN_PLAN" };
}

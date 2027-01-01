import test from "node:test";
import assert from "node:assert/strict";
import { buildTradePlan, evaluateExit } from "../src/risk-engine.js";

test("risk planner caps position by portfolio risk and liquidity", () => {
  const p = buildTradePlan({ equityUsd: 100, priceUsd: 0.001, liquidityUsd: 100000, atrPct: 4, score: 90 });
  assert.equal(p.ok, true);
  assert.ok(p.estimatedRiskUsd <= 0.500001);
  assert.ok(p.notionalUsd <= 5);
  assert.ok(p.stopPrice < p.entryPrice);
});

test("risk planner refuses weak signals and invalid data", () => {
  assert.equal(buildTradePlan({ equityUsd: 100, priceUsd: 1, liquidityUsd: 10000, score: 60 }).reason, "SIGNAL_SCORE_BELOW_THRESHOLD");
  assert.equal(buildTradePlan({ equityUsd: 0, priceUsd: 1, liquidityUsd: 10000, score: 90 }).ok, false);
});

test("exit engine prioritizes security breach and stop loss", () => {
  assert.equal(evaluateExit({ entryPrice: 1, currentPrice: 0.7, stopPrice: 0.9, securitySafe: false }).reason, "SECURITY_BREACH");
  assert.equal(evaluateExit({ entryPrice: 1, currentPrice: 0.89, stopPrice: 0.9 }).reason, "STOP_LOSS");
});

test("exit engine takes staged profit and enforces time stop", () => {
  assert.equal(evaluateExit({ entryPrice: 1, currentPrice: 1.07, stopPrice: 0.94 }).reason, "TAKE_PROFIT_1");
  assert.equal(evaluateExit({ entryPrice: 1, currentPrice: 1.13, stopPrice: 0.94, tp1Done: true }).reason, "TAKE_PROFIT_2");
  assert.equal(evaluateExit({ entryPrice: 1, currentPrice: 1.01, stopPrice: 0.94, ageMinutes: 300 }).reason, "TIME_STOP");
});

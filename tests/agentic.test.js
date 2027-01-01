import test from "node:test";
import assert from "node:assert/strict";
import { assessMarket, evaluateCandidate, shouldAllowEntry } from "../src/agentic.js";

const bullish = (symbol) => ({
  chain: "solana", symbol, change5m: 5, change1h: 15, change6h: 22, change24h: 35,
  buyRatio: 0.72, liquidityUsd: 50000, volume24hUsd: 100000, txns24h: 800,
  earlyScore: 82, earlyEligible: true,
  pairAgeHours: 12, security: { status: "SAFE" }
});

test("market regime becomes RISK_ON when breadth and buy pressure are strong", () => {
  const market = assessMarket([bullish("A"), bullish("B"), bullish("C")], { priceUsd: 180, change1h: 1.2, change6h: 2.5 });
  assert.equal(market.regime, "RISK_ON");
  assert.ok(market.breadth >= 65);
});

test("security uncertainty vetoes an otherwise attractive candidate", () => {
  const market = assessMarket([bullish("A"), bullish("B")], { priceUsd: 180, change1h: 1.2, change6h: 2.5 });
  const candidate = { ...bullish("TEST"), security: { status: "UNKNOWN" } };
  const decision = evaluateCandidate(candidate, market);
  assert.equal(decision.blocked, true);
  assert.equal(decision.decision, "AVOID");
});

test("RISK_OFF regime vetoes new entries", () => {
  const weak = (symbol) => ({
    ...bullish(symbol), change5m: -4, change1h: -9, change6h: -15,
    change24h: -20, buyRatio: 0.3
  });
  const market = assessMarket([weak("A"), weak("B"), weak("C")], { priceUsd: 180, change1h: -3.5, change6h: -6.5 });
  const decision = evaluateCandidate(bullish("TEST"), market);
  assert.equal(market.regime, "RISK_OFF");
  assert.equal(decision.blocked, true);
  assert.equal(decision.decision, "AVOID");
});

test("strong safe candidate can reach WATCH_ENTRY in RISK_ON", () => {
  const market = assessMarket([bullish("A"), bullish("B"), bullish("C")], { priceUsd: 180, change1h: 1.2, change6h: 2.5 });
  const decision = evaluateCandidate(bullish("TEST"), market);
  assert.equal(decision.blocked, false);
  assert.equal(decision.decision, "WATCH_ENTRY");
  assert.ok(decision.agentScore >= 76);
});

test("paper entry requires Solana, RISK_ON and at least five market samples", () => {
  const candidate = {
    chain: "solana", decision: "WATCH_ENTRY", agentScore: 90,
    security: { status: "SAFE" }, liquidityUsd: 50000,
    volume24hUsd: 100000, txns24h: 800, earlyScore: 82, earlyEligible: true, priceUsd: 0.001
  };
  assert.equal(shouldAllowEntry(candidate, { regime: "RISK_ON", sampleSize: 4, solBenchmarkOk: true }), false);
  assert.equal(shouldAllowEntry(candidate, { regime: "NEUTRAL", sampleSize: 8, solBenchmarkOk: true }), false);
  assert.equal(shouldAllowEntry(candidate, { regime: "RISK_ON", sampleSize: 8, solBenchmarkOk: true }), true);
  assert.equal(shouldAllowEntry({ ...candidate, chain: "base" }, { regime: "RISK_ON", sampleSize: 8, solBenchmarkOk: true }), false);
});

test("missing SOL benchmark keeps market out of RISK_ON", () => {
  const market = assessMarket([bullish("A"), bullish("B"), bullish("C")]);
  assert.equal(market.regime, "NEUTRAL");
  assert.equal(market.solBenchmarkOk, false);
  assert.equal(shouldAllowEntry({
    chain: "solana", decision: "WATCH_ENTRY", agentScore: 99,
    security: { status: "SAFE" }, liquidityUsd: 50000,
    volume24hUsd: 100000, txns24h: 800, earlyScore: 82, earlyEligible: true, priceUsd: 0.01
  }, { regime: "RISK_ON", sampleSize: 9, solBenchmarkOk: false }), false);
});

test("early accumulation score rejects missing recent-flow evidence", async () => {
  const { scoreEarlyAccumulation } = await import("../src/early-accumulation.js");
  const weak = scoreEarlyAccumulation({
    security: { status: "SAFE" }, liquidityUsd: 50000, pairAgeHours: 5,
    change5m: 1, change1h: 3, buys5m: 1, sells5m: 4, buys1h: 4, sells1h: 12,
    volume5mUsd: 500, volume1hUsd: 9000
  });
  assert.equal(weak.earlyEligible, false);
  assert.ok(weak.earlyFlags.includes("WEAK_5M_BUY_PRESSURE"));
});

test("early accumulation score flags price expansion instead of chasing it", async () => {
  const { scoreEarlyAccumulation } = await import("../src/early-accumulation.js");
  const expanded = scoreEarlyAccumulation({
    security: { status: "SAFE" }, liquidityUsd: 50000, pairAgeHours: 5,
    change5m: 12, change1h: 25, buys5m: 35, sells5m: 10, buys1h: 150, sells1h: 40,
    volume5mUsd: 12000, volume1hUsd: 40000
  });
  assert.equal(expanded.earlyEligible, false);
  assert.ok(expanded.earlyFlags.includes("PRICE_ALREADY_EXPANDED"));
});

test("early accumulation score accepts a balanced pre-breakout candidate", async () => {
  const { scoreEarlyAccumulation } = await import("../src/early-accumulation.js");
  const signal = scoreEarlyAccumulation({
    security: { status: "SAFE" }, liquidityUsd: 60000, pairAgeHours: 6,
    change5m: 2, change1h: 4, buys5m: 56, sells5m: 24,
    buys1h: 140, sells1h: 60, volume5mUsd: 30000, volume1hUsd: 100000
  });
  assert.equal(signal.earlyEligible, true);
  assert.ok(signal.earlyScore >= 68);
  assert.equal(signal.earlySignal, "EARLY_ACCUMULATION");
});

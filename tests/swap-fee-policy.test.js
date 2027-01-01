import test from "node:test";
import assert from "node:assert/strict";
import { buildJupiterSwapPolicy, classifySwapFailure } from "../src/swap-fee-policy.js";

test("builds an automatically estimated priority fee with a hard cap", () => {
  const result = buildJupiterSwapPolicy({
    availableSolLamports: 2_000_000,
    requiredSolLamports: 1_000_000,
    rentReserveLamports: 100_000,
    maxPriorityFeeLamports: 80_000
  });
  assert.equal(result.ok, true);
  assert.equal(result.jupiterRequest.dynamicComputeUnitLimit, true);
  assert.equal(result.jupiterRequest.prioritizationFeeLamports.priorityLevelWithMaxLamports.maxLamports, 80_000);
  assert.equal(result.feeBudget.maximumRequiredLamports, 1_185_000);
});

test("blocks a swap when the maximum fee and reserve cannot be covered", () => {
  const result = buildJupiterSwapPolicy({
    availableSolLamports: 1_100_000,
    requiredSolLamports: 1_000_000,
    rentReserveLamports: 100_000,
    maxPriorityFeeLamports: 80_000
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, "INSUFFICIENT_SOL_FEE_RESERVE");
});

test("rejects unsafe slippage and fee policy values", () => {
  assert.equal(buildJupiterSwapPolicy({ availableSolLamports: 1_000_000, maxSlippageBps: 301 }).reason, "INVALID_SWAP_FEE_POLICY");
  assert.equal(buildJupiterSwapPolicy({ availableSolLamports: 1_000_000, priorityLevel: "insane" }).reason, "INVALID_SWAP_FEE_POLICY");
});

test("does not blindly retry insufficient balance or slippage failures", () => {
  assert.equal(classifySwapFailure("insufficient funds").retry, false);
  assert.equal(classifySwapFailure("slippage tolerance exceeded").retry, false);
});

test("expired blockhash requires a fresh quote and rebuilt transaction", () => {
  assert.deepEqual(classifySwapFailure("Blockhash not found"), {
    action: "REQUOTE_AND_REBUILD", reason: "BLOCKHASH_EXPIRED", retry: true
  });
});

test("ambiguous network failure requires signature status check first", () => {
  assert.deepEqual(classifySwapFailure("RPC timeout"), {
    action: "CHECK_SIGNATURE_THEN_REQUOTE", reason: "AMBIGUOUS_OR_TRANSIENT_RPC_FAILURE", retry: true
  });
});

test("sniper urgency and heavy congestion select the very-high local fee percentile", () => {
  const result = buildJupiterSwapPolicy({
    availableSolLamports: 10_000_000,
    requiredSolLamports: 1_000_000,
    urgency: "sniper",
    networkCongestion: "extreme"
  });
  assert.equal(result.ok, true);
  assert.equal(result.feeStrategy, "AGGRESSIVE_ADAPTIVE");
  assert.equal(result.jupiterRequest.prioritizationFeeLamports.priorityLevelWithMaxLamports.priorityLevel, "veryHigh");
  assert.equal(result.jupiterRequest.prioritizationFeeLamports.priorityLevelWithMaxLamports.maxLamports, 5_000_000);
});

test("low congestion can use a lower percentile while keeping a hard fee cap", () => {
  const result = buildJupiterSwapPolicy({
    availableSolLamports: 2_000_000,
    requiredSolLamports: 500_000,
    networkCongestion: "low"
  });
  assert.equal(result.jupiterRequest.prioritizationFeeLamports.priorityLevelWithMaxLamports.priorityLevel, "medium");
  assert.equal(result.jupiterRequest.prioritizationFeeLamports.priorityLevelWithMaxLamports.maxLamports, 5_000_000);
});

// Jupiter swap fee policy. Configuration only: no wallet, signing, or transaction submission.
const integer = (value, fallback = 0) =>
  Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : fallback;

export const DEFAULT_SWAP_FEE_POLICY = Object.freeze({
  priorityLevel: "high",
  maxPriorityFeeLamports: 100_000,
  maxSlippageBps: 300,
  estimatedBaseFeeLamportsPerSignature: 5_000,
  retryLimit: 2
});

/**
 * Build a bounded Jupiter Swap API configuration and check a caller-supplied
 * SOL reserve. This is a preflight policy, not a guarantee of landing.
 * requiredSolLamports must include the swap input when the input is native SOL.
 */
export function buildJupiterSwapPolicy({
  availableSolLamports,
  requiredSolLamports = 0,
  signatureCount = 1,
  rentReserveLamports = 0,
  maxPriorityFeeLamports = DEFAULT_SWAP_FEE_POLICY.maxPriorityFeeLamports,
  priorityLevel = DEFAULT_SWAP_FEE_POLICY.priorityLevel,
  maxSlippageBps = DEFAULT_SWAP_FEE_POLICY.maxSlippageBps
} = {}) {
  const available = integer(availableSolLamports, -1);
  const requiredInput = integer(requiredSolLamports, -1);
  const signatures = integer(signatureCount, -1);
  const rent = integer(rentReserveLamports, -1);
  const priorityCap = integer(maxPriorityFeeLamports, -1);
  const slippage = integer(maxSlippageBps, -1);

  if ([available, requiredInput, signatures, rent, priorityCap, slippage].some(v => v < 0) ||
      signatures < 1 || priorityCap < 1 || slippage < 1 || slippage > 300 ||
      !["medium", "high", "veryHigh"].includes(priorityLevel)) {
    return { ok: false, reason: "INVALID_SWAP_FEE_POLICY" };
  }

  const baseFeeLamports = signatures * DEFAULT_SWAP_FEE_POLICY.estimatedBaseFeeLamportsPerSignature;
  const maximumRequiredLamports = requiredInput + rent + baseFeeLamports + priorityCap;
  const reserveAfterSwapLamports = available - maximumRequiredLamports;
  if (reserveAfterSwapLamports < 0) {
    return {
      ok: false,
      reason: "INSUFFICIENT_SOL_FEE_RESERVE",
      availableSolLamports: available,
      maximumRequiredLamports,
      shortfallLamports: -reserveAfterSwapLamports
    };
  }

  return {
    ok: true,
    mode: "PREFLIGHT_ONLY",
    jupiterRequest: {
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: {
        priorityLevelWithMaxLamports: {
          priorityLevel,
          maxLamports: priorityCap,
          global: false
        }
      }
    },
    maxSlippageBps: slippage,
    feeBudget: {
      baseFeeLamports,
      priorityFeeCapLamports: priorityCap,
      rentReserveLamports: rent,
      requiredInputLamports: requiredInput,
      maximumRequiredLamports,
      reserveAfterSwapLamports
    },
    safeguards: [
      "REQUOTE_BEFORE_EACH_RETRY",
      "NEVER_RESEND_AN_AMBIGUOUS_SIGNED_TRANSACTION",
      "CHECK_SIGNATURE_STATUS_BEFORE_RETRY",
      "ABORT_IF_FEE_CAP_OR_SLIPPAGE_CAP_IS_EXCEEDED"
    ]
  };
}

/**
 * Classify failure handling. A retry must use a fresh quote and rebuilt
 * transaction; an ambiguous send must be checked by signature first.
 */
export function classifySwapFailure(error) {
  const message = String(error || "").toLowerCase();
  if (/insufficient funds|insufficient lamports|insufficient balance/.test(message)) {
    return { action: "STOP", reason: "INSUFFICIENT_BALANCE", retry: false };
  }
  if (/slippage|price impact|insufficient liquidity|amount too small/.test(message)) {
    return { action: "REQUOTE_OR_SKIP", reason: "MARKET_CONDITIONS_CHANGED", retry: false };
  }
  if (/blockhash not found|block height exceeded|blockhash expired/.test(message)) {
    return { action: "REQUOTE_AND_REBUILD", reason: "BLOCKHASH_EXPIRED", retry: true };
  }
  if (/timeout|timed out|429|503|network|connection reset|fetch failed/.test(message)) {
    return { action: "CHECK_SIGNATURE_THEN_REQUOTE", reason: "AMBIGUOUS_OR_TRANSIENT_RPC_FAILURE", retry: true };
  }
  return { action: "STOP_FOR_REVIEW", reason: "UNCLASSIFIED_SWAP_FAILURE", retry: false };
}

// Jupiter swap fee policy. Configuration only: no wallet, signing, or transaction submission.
const integer = (value, fallback = 0) =>
  Number.isSafeInteger(Number(value)) && Number(value) >= 0 ? Number(value) : fallback;

export const DEFAULT_SWAP_FEE_POLICY = Object.freeze({
  priorityLevel: "auto",
  maxPriorityFeeLamports: 5_000_000, // 0.005 SOL hard ceiling; tune per strategy and wallet budget.
  maxSlippageBps: 300,
  estimatedBaseFeeLamportsPerSignature: 5_000,
  retryLimit: 2
});

function selectPriorityLevel({ urgency, networkCongestion, requested }) {
  if (requested !== "auto") return requested;
  if (urgency === "sniper" || networkCongestion === "high" || networkCongestion === "extreme") return "veryHigh";
  if (networkCongestion === "low" && urgency === "normal") return "medium";
  return "high";
}

/**
 * Build a bounded Jupiter Swap API configuration and check a caller-supplied
 * SOL reserve. Jupiter estimates the local writable-account fee market;
 * urgency selects the percentile and maxPriorityFeeLamports is the hard cap.
 * This is preflight only, not a guarantee of landing.
 */
export function buildJupiterSwapPolicy({
  availableSolLamports,
  requiredSolLamports = 0,
  signatureCount = 1,
  rentReserveLamports = 0,
  maxPriorityFeeLamports = DEFAULT_SWAP_FEE_POLICY.maxPriorityFeeLamports,
  priorityLevel = DEFAULT_SWAP_FEE_POLICY.priorityLevel,
  urgency = "normal",
  networkCongestion = "normal",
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
      !["auto", "medium", "high", "veryHigh"].includes(priorityLevel) ||
      !["normal", "sniper"].includes(urgency) ||
      !["low", "normal", "high", "extreme"].includes(networkCongestion)) {
    return { ok: false, reason: "INVALID_SWAP_FEE_POLICY" };
  }

  const selectedPriority = selectPriorityLevel({ urgency, networkCongestion, requested: priorityLevel });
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
    feeStrategy: urgency === "sniper" || networkCongestion === "high" || networkCongestion === "extreme"
      ? "AGGRESSIVE_ADAPTIVE"
      : "BALANCED_ADAPTIVE",
    jupiterRequest: {
      wrapAndUnwrapSol: true,
      dynamicComputeUnitLimit: true,
      prioritizationFeeLamports: {
        priorityLevelWithMaxLamports: {
          priorityLevel: selectedPriority,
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
      "USE_LOCAL_WRITABLE_ACCOUNT_FEE_MARKET",
      "SIMULATE_AND_SET_DYNAMIC_COMPUTE_UNIT_LIMIT",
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

// Agentic market reasoning for Human Greed Hunter AI.
// Deterministic, auditable specialist agents; no paid LLM and no live execution.
const clamp = (n, lo = 0, hi = 100) => Math.max(lo, Math.min(hi, Number.isFinite(n) ? n : lo));
const num = (v) => Number.isFinite(Number(v)) ? Number(v) : 0;

export function assessMarket(candidates = [], solContext = null) {
  const rows = candidates.filter(c => c.chain === "solana");
  if (!rows.length) return {
    regime: "UNKNOWN", confidence: 0, breadth: 0, avgChange1h: 0,
    buyPressure: 0, reason: "Tidak cukup data Solana untuk membaca rezim pasar."
  };
  const avg = (key) => rows.reduce((s, c) => s + num(c[key]), 0) / rows.length;
  const positive1h = rows.filter(c => num(c.change1h) > 0).length / rows.length;
  const positive6h = rows.filter(c => num(c.change6h) > 0).length / rows.length;
  const buyPressure = avg("buyRatio");
  const avgChange1h = avg("change1h");
  const avgChange6h = avg("change6h");
  const liquidity = avg("liquidityUsd");
  const volume = avg("volume24hUsd");
  const breadth = Math.round(100 * (positive1h * 0.55 + positive6h * 0.45));
  let regime = "NEUTRAL";
  const sol1h = num(solContext?.change1h);
  const sol6h = num(solContext?.change6h);
  const solBenchmarkOk = !!solContext && Number(solContext.priceUsd) > 0;
  if (breadth >= 65 && avgChange1h > 0 && buyPressure >= 0.53 &&
      solBenchmarkOk && sol1h > -1 && sol6h > -2) regime = "RISK_ON";
  if (breadth <= 35 || (avgChange1h < -3 && buyPressure < 0.46) ||
      (solBenchmarkOk && (sol1h <= -3 || sol6h <= -6))) regime = "RISK_OFF";
  const confidence = Math.round(clamp(35 + Math.abs(breadth - 50) * 0.7 + Math.min(15, rows.length)));
  const reason = regime === "RISK_ON"
    ? "Breadth positif dan tekanan beli mendukung momentum."
    : regime === "RISK_OFF"
      ? "Breadth melemah atau tekanan jual dominan; entry baru harus dihentikan."
      : "Sinyal pasar campuran; seleksi token harus lebih ketat.";
  return {
    regime, confidence, breadth, avgChange1h: Number(avgChange1h.toFixed(2)),
    avgChange6h: Number(avgChange6h.toFixed(2)), buyPressure: Number(buyPressure.toFixed(3)),
    avgLiquidityUsd: Math.round(liquidity), avgVolume24hUsd: Math.round(volume),
    sampleSize: rows.length, solBenchmarkOk,
    solPriceUsd: solBenchmarkOk ? Number(solContext.priceUsd) : null,
    solChange1h: solBenchmarkOk ? Number(sol1h.toFixed(2)) : null,
    solChange6h: solBenchmarkOk ? Number(sol6h.toFixed(2)) : null,
    reason: !solBenchmarkOk ? "Benchmark SOL tidak tersedia; sistem tidak boleh membuka posisi baru." : reason
  };
}

export function evaluateCandidate(c, market) {
  // Four specialist agents independently score momentum, order flow, liquidity and safety.
  const c5 = num(c.change5m), c1 = num(c.change1h), c6 = num(c.change6h), c24 = num(c.change24h);
  const buyRatio = num(c.buyRatio);
  const liq = num(c.liquidityUsd), vol = num(c.volume24hUsd), tx = num(c.txns24h);
  const momentum = clamp(50 + c5 * 0.45 + c1 * 0.30 + c6 * 0.12 + c24 * 0.08);
  const flow = clamp(25 + buyRatio * 55 + Math.min(20, tx / 20));
  const depth = clamp(Math.min(45, Math.log10(Math.max(1, liq)) * 7) +
    Math.min(35, Math.log10(Math.max(1, vol)) * 6) +
    (liq > 0 ? clamp(20 - Math.abs(vol / liq - 2) * 5, 0, 20) : 0));
  const sec = c.security?.status === "SAFE" ? 100 : c.security?.status === "RISK" ? 0 : 20;
  const riskFlags = [];
  if (liq < 20000) riskFlags.push("LIQUIDITY_TOO_LOW");
  if (tx < 50) riskFlags.push("LOW_ACTIVITY");
  if (vol / Math.max(liq, 1) > 12) riskFlags.push("VOLUME_LIQUIDITY_ANOMALY");
  if (c5 > 25 || c1 > 90) riskFlags.push("PUMP_CHASING_RISK");
  if (c.security?.status !== "SAFE") riskFlags.push("SECURITY_NOT_CONFIRMED");
  if (c.pairAgeHours > 0 && c.pairAgeHours < 1) riskFlags.push("VERY_NEW_PAIR");
  const marketAdj = market.regime === "RISK_ON" ? 5 : market.regime === "RISK_OFF" ? -25 : -5;
  const consensus = Math.round(clamp(momentum * 0.28 + flow * 0.25 + depth * 0.22 + sec * 0.25 + marketAdj));
  const blocked = c.security?.status !== "SAFE" || c.earlyEligible !== true || liq < 20000 || tx < 50 ||
    riskFlags.includes("VOLUME_LIQUIDITY_ANOMALY") || riskFlags.includes("PUMP_CHASING_RISK") ||
    market.regime === "RISK_OFF" || !market.solBenchmarkOk;
  const decision = blocked ? "AVOID" : consensus >= 76 ? "WATCH_ENTRY" : "WATCH";
  return {
    agentScore: consensus, decision, blocked, riskFlags,
    agents: {
      momentum: Math.round(momentum), orderFlow: Math.round(flow),
      liquidity: Math.round(depth), security: Math.round(sec)
    },
    explanation: blocked
      ? "Satu atau lebih agen risiko memveto entry: " + (riskFlags.join(", ") || "market risk-off")
      : "Konsensus agen lolos filter awal; tetap perlu konfirmasi pada siklus berikutnya."
  };
}

export function shouldAllowEntry(candidate, market) {
  return candidate.chain === "solana" &&
    market.regime === "RISK_ON" &&
    market.solBenchmarkOk === true &&
    Number(market.sampleSize || 0) >= 5 &&
    candidate.decision === "WATCH_ENTRY" &&
    Number(candidate.agentScore || 0) >= 76 &&\n    candidate.earlyEligible === true && Number(candidate.earlyScore || 0) >= 68 &&
    candidate.security?.status === "SAFE" &&
    Number(candidate.liquidityUsd || 0) >= 20000 &&
    Number(candidate.volume24hUsd || 0) >= 30000 &&
    Number(candidate.txns24h || 0) >= 50 &&
    Number(candidate.priceUsd || 0) > 0;
}

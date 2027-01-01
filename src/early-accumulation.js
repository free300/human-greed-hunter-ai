// Early-accumulation intelligence: seeks buying pressure before a large price expansion.
// Scores are heuristic evidence, not a prediction or guarantee.
const n = v => Number.isFinite(Number(v)) ? Number(v) : 0;
const clamp = v => Math.max(0, Math.min(100, Math.round(v)));

export function scoreEarlyAccumulation(c) {
  const buys5 = n(c.buys5m), sells5 = n(c.sells5m);
  const buys1 = n(c.buys1h), sells1 = n(c.sells1h);
  const tx5 = buys5 + sells5, tx1 = buys1 + sells1;
  const ratio5 = tx5 ? buys5 / tx5 : 0;
  const ratio1 = tx1 ? buys1 / tx1 : 0;
  const vol5 = n(c.volume5mUsd), vol1 = n(c.volume1hUsd);
  const liq = n(c.liquidityUsd);
  const age = n(c.pairAgeHours);
  const change5 = n(c.change5m), change1 = n(c.change1h);
  const flow5 = clamp((ratio5 - 0.45) * 180 + Math.min(18, tx5 * 1.5));
  const flow1 = clamp((ratio1 - 0.45) * 150 + Math.min(18, tx1 * 0.35));
  const acceleration = vol1 > 0 ? clamp((vol5 * 12 / vol1) * 45) : 0;
  const earlyPrice = change5 >= -2 && change5 <= 8 && change1 >= -4 && change1 <= 18
    ? clamp(100 - Math.max(0, change5) * 5 - Math.max(0, change1) * 2) : 0;
  const depth = clamp(Math.log10(Math.max(1, liq)) * 12 - 25);
  const ageScore = age >= 0.25 && age <= 72 ? 100 : age > 72 && age <= 168 ? 55 : 0;
  const dataReady = tx5 >= 5 && tx1 >= 12 && vol5 > 0 && vol1 > 0 && liq >= 15000;
  const score = clamp(flow5 * 0.28 + flow1 * 0.22 + acceleration * 0.18 +
    earlyPrice * 0.16 + depth * 0.10 + ageScore * 0.06);
  const flags = [];
  if (!dataReady) flags.push("INSUFFICIENT_RECENT_DATA");
  if (change5 > 8 || change1 > 18) flags.push("PRICE_ALREADY_EXPANDED");
  if (ratio5 < 0.5) flags.push("WEAK_5M_BUY_PRESSURE");
  if (liq < 15000) flags.push("THIN_LIQUIDITY");
  if (age > 0 && age < 0.25) flags.push("VERY_NEW_POOL");
  if (c.security?.status !== "SAFE") flags.push("SECURITY_NOT_CONFIRMED");
  const eligible = dataReady && score >= 68 && ratio5 >= 0.55 && ratio1 >= 0.52 &&
    change5 <= 8 && change1 <= 18 && age >= 0.25 && age <= 168 &&
    c.security?.status === "SAFE";
  return {
    earlyScore: score,
    earlySignal: eligible ? "EARLY_ACCUMULATION" : "WATCH",
    earlyEligible: eligible,
    recentBuyRatio5m: Number(ratio5.toFixed(3)),
    recentBuyRatio1h: Number(ratio1.toFixed(3)),
    txns5m: tx5,
    txns1h: tx1,
    volume5mUsd: Math.round(vol5),
    volume1hUsd: Math.round(vol1),
    earlyFlags: flags
  };
}

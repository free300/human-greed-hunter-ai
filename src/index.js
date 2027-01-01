// Human Greed Hunter AI — PAPER TRADING ONLY (tidak ada transaksi blockchain sungguhan)
import { assessMarket, evaluateCandidate, shouldAllowEntry } from "./agentic.js";
import { scoreEarlyAccumulation } from "./early-accumulation.js";
import { buildOnchainIntelligence } from "./onchain-intelligence.js";

const START_BALANCE = 50;
const STAKE = 5;
const MAX_POS = 3;
const STOP_LOSS = 0.12;
const TAKE_PROFIT = 0.25;
const DAILY_LOSS_LIMIT = 5;
const SIM_COST_PCT = 0.01; // simulasi fee + slippage per transaksi (beli dan jual). Ubah ke 0 untuk menonaktifkan.
const STALE_MS = 60 * 60 * 1000; // posisi tanpa data harga selama ini ditutup paksa
const LOCK_MS = 55 * 1000; // satu cycle maksimal 55 detik
const SCAN_LIMIT = 12; // jumlah token yang dicek per scan (menjaga batas subrequest paket gratis)
const MIN_SCORE = 68;

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });

async function get(url) {
  const r = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw Error("Upstream HTTP " + r.status);
  return r.json();
}

async function security(chain, address) {
  try {
    if (chain === "solana") {
      const d = await get("https://api.rugcheck.xyz/v1/tokens/" + encodeURIComponent(address) + "/report/summary");
      const risks = Array.isArray(d.risks) ? d.risks : [];
      const bad = risks.some(x => ["danger", "critical", "high"].includes(String(x.level || x.severity || "").toLowerCase()));
      return {
        status: bad ? "RISK" : Array.isArray(d.risks) ? "SAFE" : "UNKNOWN",
        source: "RugCheck",
        notes: risks.slice(0, 3).map(x => x.name || x.description || x.level)
      };
    }
    const id = { ethereum: "1", base: "8453", bsc: "56" }[chain];
    if (!id) return { status: "UNKNOWN", source: "none", notes: [] };
    const d = await get("https://api.gopluslabs.io/api/v1/token_security/" + id + "?contract_addresses=" + encodeURIComponent(address));
    const t = d.result && d.result[address.toLowerCase()];
    if (!t) return { status: "UNKNOWN", source: "GoPlus", notes: [] };
    const flags = ["is_honeypot", "is_mintable", "cannot_sell_all", "owner_change_balance"];
    const bad = flags.filter(k => t[k] === "1");
    return { status: bad.length ? "RISK" : "SAFE", source: "GoPlus", notes: bad };
  } catch (e) {
    return { status: "UNKNOWN", source: chain === "solana" ? "RugCheck" : "GoPlus", notes: [e.message] };
  }
}

async function solMarketContext() {
  try {
    const wrappedSol = "So11111111111111111111111111111111111111112";
    const d = await get("https://api.dexscreener.com/latest/dex/tokens/" + wrappedSol);
    const p = (d.pairs || [])
      .filter(x => String(x.chainId).toLowerCase() === "solana")
      .sort((a, b) => Number(b.liquidity?.usd || 0) - Number(a.liquidity?.usd || 0))[0];
    if (!p) return null;
    return {
      priceUsd: Number(p.priceUsd || 0),
      change1h: Number(p.priceChange?.h1 || 0),
      change6h: Number(p.priceChange?.h6 || 0),
      change24h: Number(p.priceChange?.h24 || 0),
      liquidityUsd: Number(p.liquidity?.usd || 0),
      volume24hUsd: Number(p.volume?.h24 || 0)
    };
  } catch (e) { return null; }
}

async function scan(limit = SCAN_LIMIT) {
  const urls = [
    "https://api.dexscreener.com/token-boosts/latest/v1",
    "https://api.dexscreener.com/token-boosts/top/v1",
    "https://api.dexscreener.com/token-profiles/latest/v1"
  ];
  const batches = await Promise.allSettled(urls.map(u => get(u)));
  const found = new Map();
  const allowed = new Set(["solana"]);
  for (const b of batches) {
    if (b.status === "fulfilled" && Array.isArray(b.value)) {
      for (const x of b.value) {
        const chain = String(x.chainId || "").toLowerCase();
        if (allowed.has(chain) && x.tokenAddress) found.set(chain + ":" + x.tokenAddress, { chain, address: x.tokenAddress });
      }
    }
  }
  const items = [...found.values()].slice(0, limit);
  const results = await Promise.all(items.map(async item => {
    try {
      const d = await get("https://api.dexscreener.com/latest/dex/tokens/" + encodeURIComponent(item.address));
      const pairs = (d.pairs || [])
        .filter(p => String(p.chainId).toLowerCase() === item.chain)
        .sort((a, b) => Number(b.liquidity?.usd || 0) - Number(a.liquidity?.usd || 0));
      const p = pairs[0];
      if (!p) return null;
      const liq = Number(p.liquidity?.usd || 0);
      const vol = Number(p.volume?.h24 || 0);
      const tx = Number(p.txns?.h24?.buys || 0) + Number(p.txns?.h24?.sells || 0);
      const buys5m = Number(p.txns?.m5?.buys || 0), sells5m = Number(p.txns?.m5?.sells || 0);
      const buys1h = Number(p.txns?.h1?.buys || 0), sells1h = Number(p.txns?.h1?.sells || 0);
      const change = Number(p.priceChange?.h24 || 0);
      const sec = await security(item.chain, item.address);
      let score =
        Math.min(25, Math.max(0, change) * 1.25) +
        Math.min(25, Math.log10(Math.max(1, vol)) * 4) +
        Math.min(25, Math.log10(Math.max(1, liq)) * 4) +
        Math.min(15, tx / 20);
      score = Math.max(0, Math.min(100, Math.round(score + (sec.status === "RISK" ? -40 : 0))));
      return {
        chain: item.chain,
        address: item.address,
        name: p.baseToken?.name || "Unknown",
        symbol: p.baseToken?.symbol || "???",
        url: p.url,
        priceUsd: Number(p.priceUsd || 0),
        liquidityUsd: Math.round(liq),
        volume24hUsd: Math.round(vol),
        txns24h: tx,
        buys5m, sells5m, buys1h, sells1h,
        volume5mUsd: Number(p.volume?.m5 || 0),
        volume1hUsd: Number(p.volume?.h1 || 0),
        change24h: Number(change.toFixed(2)),
        change5m: Number(p.priceChange?.m5 || 0),
        change1h: Number(p.priceChange?.h1 || 0),
        change6h: Number(p.priceChange?.h6 || 0),
        buyRatio: (Number(p.txns?.h24?.buys || 0) + 1) / (Number(p.txns?.h24?.buys || 0) + Number(p.txns?.h24?.sells || 0) + 2),
        pairAgeHours: p.pairCreatedAt ? Math.max(0, (Date.now() - Number(p.pairCreatedAt)) / 3600000) : 0,
        fdvUsd: Number(p.fdv || 0),
        score,
        security: sec
      };
    } catch (e) {
      return null;
    }
  }));
  const rawCandidates = results.filter(Boolean).sort((a, b) => b.score - a.score);
  const solContext = await solMarketContext();
  const market = assessMarket(rawCandidates, solContext);
  const candidates = rawCandidates.map(c => {
    const early = scoreEarlyAccumulation(c);
    const enriched = { ...c, ...early };
    return { ...enriched, ...evaluateCandidate(enriched, market) };
  }).sort((a, b) => (b.earlyScore - a.earlyScore) || (b.agentScore - a.agentScore));
  return { ok: true, scannedAt: new Date().toISOString(), market, solMarket: solContext, marketDataScope: "DEXSCREENER_FEATURED_PROFILES_AND_BOOSTS", candidates };
}

// Harga terkini satu token (langsung per token, tidak tergantung daftar scan)
async function quote(chain, address) {
  try {
    const d = await get("https://api.dexscreener.com/latest/dex/tokens/" + encodeURIComponent(address));
    const pairs = (d.pairs || [])
      .filter(p => String(p.chainId).toLowerCase() === chain)
      .sort((a, b) => Number(b.liquidity?.usd || 0) - Number(a.liquidity?.usd || 0));
    const p = pairs[0];
    const price = p ? Number(p.priceUsd || 0) : 0;
    return price > 0 ? { price, liq: Number(p.liquidity?.usd || 0) } : null;
  } catch (e) {
    return null;
  }
}

async function ensureState(env) {
  await env.DB.prepare("INSERT OR IGNORE INTO engine_state(id,running,balance,realized,daily_loss,day) VALUES(1,1,?,0,0,?)")
    .bind(START_BALANCE, new Date().toISOString().slice(0, 10)).run();
}

async function state(env) {
  const r = await env.DB.prepare("SELECT * FROM engine_state WHERE id=1").first();
  if (!r) return { running: false, balance: START_BALANCE, realized: 0, loss: 0, positions: [], history: [], last_scan: null, last_error: null };
  const [p, h] = await Promise.all([
    env.DB.prepare("SELECT * FROM paper_positions ORDER BY opened_at DESC").all(),
    env.DB.prepare("SELECT * FROM paper_trades ORDER BY closed_at DESC LIMIT 30").all()
  ]);
  return {
    running: !!r.running, balance: r.balance, realized: r.realized, loss: r.daily_loss, day: r.day,
    positions: p.results || [], history: h.results || [], last_scan: r.last_scan, last_error: r.last_error
  };
}

async function recordEarlySignals(env, candidates, nowIso) {
  const rows = candidates.filter(c => c.earlyEligible === true && Number(c.earlyScore || 0) >= 68).slice(0, 8);
  if (!rows.length) return 0;
  const stmts = rows.map(c => env.DB.prepare("INSERT OR IGNORE INTO signal_observations(token_key,address,symbol,observed_at,entry_price,early_score,agent_score) VALUES(?,?,?,?,?,?,?)").bind(c.chain + ":" + c.address, c.address, c.symbol, nowIso, c.priceUsd, c.earlyScore, c.agentScore || 0));
  await env.DB.batch(stmts);
  return rows.length;
}

async function evaluatePendingSignals(env, nowIso) {
  const t = Date.parse(nowIso);
  const due5 = new Date(t - 5 * 60000).toISOString();
  const due15 = new Date(t - 15 * 60000).toISOString();
  const due30 = new Date(t - 30 * 60000).toISOString();
  const due60 = new Date(t - 60 * 60000).toISOString();
  const pending = await env.DB.prepare("SELECT * FROM signal_observations WHERE (return_5m IS NULL AND observed_at<=?) OR (return_15m IS NULL AND observed_at<=?) OR (return_30m IS NULL AND observed_at<=?) OR (return_60m IS NULL AND observed_at<=?) ORDER BY COALESCE(updated_at,observed_at) LIMIT 5").bind(due5, due15, due30, due60).all();
  const updates = [];
  for (const row of pending.results || []) {
    const q = await quote("solana", row.address);
    if (!q || !(Number(row.entry_price) > 0)) {
      updates.push(env.DB.prepare("UPDATE signal_observations SET updated_at=? WHERE id=?").bind(nowIso, row.id));
      continue;
    }
    const ret = (q.price / Number(row.entry_price) - 1) * 100;
    const fields = []; const values = [];
    if (row.return_5m == null && Date.parse(row.observed_at) <= t - 5 * 60000) { fields.push("return_5m=?"); values.push(ret); }
    if (row.return_15m == null && Date.parse(row.observed_at) <= t - 15 * 60000) { fields.push("return_15m=?"); values.push(ret); }
    if (row.return_30m == null && Date.parse(row.observed_at) <= t - 30 * 60000) { fields.push("return_30m=?"); values.push(ret); }
    if (row.return_60m == null && Date.parse(row.observed_at) <= t - 60 * 60000) { fields.push("return_60m=?"); values.push(ret); }
    if (fields.length) { fields.push("updated_at=?"); values.push(nowIso, row.id); updates.push(env.DB.prepare("UPDATE signal_observations SET " + fields.join(",") + " WHERE id=?").bind(...values)); }
  }
  if (updates.length) await env.DB.batch(updates);
  return updates.length;
}

async function signalReport(env) {
  const [summary, recent] = await env.DB.batch([
    env.DB.prepare("SELECT COUNT(*) AS observations, SUM(CASE WHEN return_5m IS NOT NULL THEN 1 ELSE 0 END) AS n5, AVG(return_5m) AS avg5, AVG(CASE WHEN return_5m IS NOT NULL THEN CASE WHEN return_5m>0 THEN 1.0 ELSE 0.0 END END) AS win5, SUM(CASE WHEN return_15m IS NOT NULL THEN 1 ELSE 0 END) AS n15, AVG(return_15m) AS avg15, AVG(CASE WHEN return_15m IS NOT NULL THEN CASE WHEN return_15m>0 THEN 1.0 ELSE 0.0 END END) AS win15, SUM(CASE WHEN return_30m IS NOT NULL THEN 1 ELSE 0 END) AS n30, AVG(return_30m) AS avg30, AVG(CASE WHEN return_30m IS NOT NULL THEN CASE WHEN return_30m>0 THEN 1.0 ELSE 0.0 END END) AS win30, SUM(CASE WHEN return_60m IS NOT NULL THEN 1 ELSE 0 END) AS n60, AVG(return_60m) AS avg60, AVG(CASE WHEN return_60m IS NOT NULL THEN CASE WHEN return_60m>0 THEN 1.0 ELSE 0.0 END END) AS win60 FROM signal_observations"),
    env.DB.prepare("SELECT symbol,address,observed_at,entry_price,early_score,agent_score,return_5m,return_15m,return_30m,return_60m FROM signal_observations ORDER BY observed_at DESC LIMIT 30")
  ]);
  return { ok: true, mode: "PAPER_ONLY", methodology: "Forward returns from first qualifying early-accumulation observation; no future data used for scoring.", summary: summary.results[0], recent: recent.results || [] };
}
// Satu cycle: tutup posisi (stop loss / take profit), lalu cari entry baru. Semua dicatat di paper_orders.
async function processCycle(env) {
  await ensureState(env);
  const nowIso = new Date().toISOString();
  const lock = await env.DB.prepare(
    "UPDATE engine_state SET lock_until=? WHERE id=1 AND running=1 AND (lock_until IS NULL OR lock_until<?)"
  ).bind(new Date(Date.now() + LOCK_MS).toISOString(), nowIso).run();
  if (!lock.meta || !lock.meta.changes) return; // engine berhenti, atau cycle lain masih berjalan

  try {
    const [stR, posR] = await env.DB.batch([
      env.DB.prepare("SELECT * FROM engine_state WHERE id=1"),
      env.DB.prepare("SELECT * FROM paper_positions ORDER BY id")
    ]);
    const st = stR.results[0];
    let balance = Number(st.balance);
    let realized = Number(st.realized);
    let dailyLoss = Number(st.daily_loss);
    let day = st.day;
    const today = nowIso.slice(0, 10);
    if (day !== today) { day = today; dailyLoss = 0; }

    const stmts = [];
    const open = [];

    const closePos = (p, price, reason) => {
      const units = Number(p.units);
      const fee = units * price * SIM_COST_PCT;
      const proceeds = units * price - fee;
      const pnl = proceeds - Number(p.stake);
      balance += proceeds;
      realized += pnl;
      if (pnl < 0) dailyLoss += -pnl;
      stmts.push(
        env.DB.prepare("INSERT INTO paper_trades(chain,address,symbol,entry_price,exit_price,stake,pnl,reason,closed_at,opened_at) VALUES(?,?,?,?,?,?,?,?,?,?)")
          .bind(p.chain, p.address, p.symbol, p.entry_price, price, p.stake, pnl, reason, nowIso, p.opened_at),
        env.DB.prepare("INSERT INTO paper_orders(ts,side,chain,address,symbol,price,units,usd,fee,pnl,reason,balance_after) VALUES(?,'SELL',?,?,?,?,?,?,?,?,?,?)")
          .bind(nowIso, p.chain, p.address, p.symbol, price, units, proceeds, fee, pnl, reason, balance),
        env.DB.prepare("DELETE FROM paper_positions WHERE id=?").bind(p.id)
      );
    };

    // 1) Cek harga tiap posisi terbuka langsung per token
    const positions = posR.results || [];
    const quotes = await Promise.all(positions.map(p => quote(p.chain, p.address)));
    positions.forEach((p, i) => {
      const q = quotes[i];
      if (q) {
        const move = q.price / Number(p.entry_price) - 1;
        if (move <= -STOP_LOSS) closePos(p, q.price, "STOP LOSS");
        else if (move >= TAKE_PROFIT) closePos(p, q.price, "TAKE PROFIT");
        else {
          stmts.push(env.DB.prepare("UPDATE paper_positions SET last_price=?,updated_at=? WHERE id=?").bind(q.price, nowIso, p.id));
          open.push(p);
        }
      } else if (Date.now() - Date.parse(p.updated_at) > STALE_MS) {
        closePos(p, Number(p.last_price), "NO PRICE DATA"); // harga tidak tersedia > 1 jam
      } else {
        open.push(p);
      }
    });

    // 2) Scan tetap berjalan meski slot posisi penuh agar sinyal dapat dievaluasi.
    const canEnter = () => open.length < MAX_POS && balance >= STAKE && dailyLoss < DAILY_LOSS_LIMIT;
    const result = await scan();
    await recordEarlySignals(env, result.candidates, nowIso);
    await evaluatePendingSignals(env, nowIso);
    if (canEnter()) {
      const eligible = result.candidates.filter(c =>
        shouldAllowEntry(c, result.market) &&
        !open.some(p => p.chain === c.chain && p.address === c.address)
      );
      let seen = new Set();
      if (eligible.length) {
        const keys = eligible.map(c => c.chain + ":" + c.address);
        const q = await env.DB.prepare("SELECT token_key FROM paper_seen WHERE token_key IN (" + keys.map(() => "?").join(",") + ")")
          .bind(...keys).all();
        seen = new Set((q.results || []).map(r => r.token_key));
      }
      for (const c of eligible) {
        if (!canEnter()) break;
        const key = c.chain + ":" + c.address;
        if (seen.has(key)) continue;
        const fee = STAKE * SIM_COST_PCT;
        const units = (STAKE - fee) / c.priceUsd;
        balance -= STAKE;
        stmts.push(
          env.DB.prepare("INSERT INTO paper_positions(chain,address,symbol,entry_price,last_price,units,stake,opened_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)")
            .bind(c.chain, c.address, c.symbol, c.priceUsd, c.priceUsd, units, STAKE, nowIso, nowIso),
          env.DB.prepare("INSERT OR IGNORE INTO paper_seen(token_key,first_seen) VALUES(?,?)").bind(key, nowIso),
          env.DB.prepare("INSERT INTO paper_orders(ts,side,chain,address,symbol,price,units,usd,fee,pnl,reason,balance_after) VALUES(?,'BUY',?,?,?,?,?,?,?,NULL,?,?)")
            .bind(nowIso, c.chain, c.address, c.symbol, c.priceUsd, units, STAKE, fee, "ENTRY score " + c.score, balance)
        );
        open.push({ chain: c.chain, address: c.address });
      }
    }

    stmts.push(
      env.DB.prepare("UPDATE engine_state SET balance=?,realized=?,daily_loss=?,day=?,last_scan=?,last_error=NULL WHERE id=1")
        .bind(balance, realized, dailyLoss, day, nowIso)
    );
    await env.DB.batch(stmts);
  } catch (e) {
    await env.DB.prepare("UPDATE engine_state SET last_error=? WHERE id=1").bind(String(e.message || e).slice(0, 500)).run();
  } finally {
    await env.DB.prepare("UPDATE engine_state SET lock_until=NULL WHERE id=1").run();
  }
}

// Laporan lengkap: ringkasan untung-rugi, posisi terbuka, per hari, per alasan exit, log transaksi
async function buildReport(env) {
  await ensureState(env);
  const [stR, posR, totR, dayR, reasonR, orderR, tradeR, feeR] = await env.DB.batch([
    env.DB.prepare("SELECT * FROM engine_state WHERE id=1"),
    env.DB.prepare("SELECT * FROM paper_positions ORDER BY opened_at DESC"),
    env.DB.prepare(
      "SELECT COUNT(*) AS n, COALESCE(SUM(CASE WHEN pnl>0 THEN 1 ELSE 0 END),0) AS wins, " +
      "COALESCE(SUM(CASE WHEN pnl<=0 THEN 1 ELSE 0 END),0) AS losses, COALESCE(SUM(pnl),0) AS pnl, " +
      "COALESCE(SUM(CASE WHEN pnl>0 THEN pnl END),0) AS gross_win, COALESCE(SUM(CASE WHEN pnl<0 THEN pnl END),0) AS gross_loss, " +
      "MAX(pnl) AS best, MIN(pnl) AS worst FROM paper_trades"
    ),
    env.DB.prepare("SELECT substr(closed_at,1,10) AS day, COUNT(*) AS trades, SUM(pnl) AS pnl FROM paper_trades GROUP BY day ORDER BY day DESC LIMIT 14"),
    env.DB.prepare("SELECT reason, COUNT(*) AS trades, SUM(pnl) AS pnl FROM paper_trades GROUP BY reason ORDER BY trades DESC"),
    env.DB.prepare("SELECT * FROM paper_orders ORDER BY id DESC LIMIT 50"),
    env.DB.prepare("SELECT * FROM paper_trades ORDER BY id DESC LIMIT 50"),
    env.DB.prepare("SELECT COALESCE(SUM(fee),0) AS fees, COUNT(*) AS orders FROM paper_orders")
  ]);
  const st = stR.results[0];
  const tot = totR.results[0];
  const positions = (posR.results || []).map(p => {
    const value = Number(p.units) * Number(p.last_price);
    const pnl = value - Number(p.stake);
    return {
      symbol: p.symbol, chain: p.chain, address: p.address, opened_at: p.opened_at,
      entry_price: p.entry_price, last_price: p.last_price, units: p.units, stake: p.stake,
      value, pnl, pnl_pct: Number(p.stake) ? pnl / Number(p.stake) : 0
    };
  });
  const openValue = positions.reduce((a, p) => a + p.value, 0);
  const unrealized = positions.reduce((a, p) => a + p.pnl, 0);
  const balance = Number(st.balance);
  const equity = balance + openValue;
  const n = Number(tot.n), wins = Number(tot.wins), losses = Number(tot.losses);
  const grossWin = Number(tot.gross_win), grossLoss = Number(tot.gross_loss);
  const trades = (tradeR.results || []).map(t => ({
    ...t,
    pnl_pct: Number(t.stake) ? Number(t.pnl) / Number(t.stake) : 0,
    hold_minutes: t.opened_at ? Math.round((Date.parse(t.closed_at) - Date.parse(t.opened_at)) / 60000) : null
  }));
  return {
    ok: true,
    generated_at: new Date().toISOString(),
    mode: "PAPER_ONLY",
    config: {
      start_balance: START_BALANCE, stake: STAKE, max_positions: MAX_POS, stop_loss: STOP_LOSS,
      take_profit: TAKE_PROFIT, daily_loss_limit: DAILY_LOSS_LIMIT, sim_cost_pct: SIM_COST_PCT
    },
    engine: { running: !!st.running, last_scan: st.last_scan, last_error: st.last_error, day: st.day, daily_loss: Number(st.daily_loss) },
    summary: {
      start_balance: START_BALANCE,
      cash: balance,
      open_value: openValue,
      equity,
      total_pnl: equity - START_BALANCE,
      total_return_pct: (equity - START_BALANCE) / START_BALANCE,
      realized_pnl: Number(st.realized),
      unrealized_pnl: unrealized,
      closed_trades: n,
      wins,
      losses,
      win_rate: n ? wins / n : null,
      avg_win: wins ? grossWin / wins : null,
      avg_loss: losses && grossLoss ? grossLoss / losses : null,
      best_trade: tot.best,
      worst_trade: tot.worst,
      profit_factor: grossLoss ? grossWin / Math.abs(grossLoss) : null,
      fees_paid: Number(feeR.results[0].fees),
      orders: Number(feeR.results[0].orders),
      open_positions: positions.length
    },
    positions,
    by_day: dayR.results || [],
    by_reason: reasonR.results || [],
    orders: orderR.results || [],
    trades
  };
}

function pickOnchainEvent(tx, receivedAt) {
  if (!tx || typeof tx !== "object") return null;
  const signature = String(tx.signature || tx.transaction?.signatures?.[0] || "").trim();
  if (!signature || signature.length > 180) return null;
  const tokenTransfers = Array.isArray(tx.tokenTransfers) ? tx.tokenTransfers.slice(0, 100).map(x => ({
    mint: String(x.mint || "").slice(0, 80),
    from: String(x.fromUserAccount || x.fromTokenAccount || "").slice(0, 100),
    to: String(x.toUserAccount || x.toTokenAccount || "").slice(0, 100),
    amount: Number(x.tokenAmount || 0)
  })) : [];
  const nativeTransfers = Array.isArray(tx.nativeTransfers) ? tx.nativeTransfers.slice(0, 100).map(x => ({
    from: String(x.fromUserAccount || "").slice(0, 100),
    to: String(x.toUserAccount || "").slice(0, 100),
    amountLamports: Number(x.amount || 0)
  })) : [];
  const accountKeys = Array.isArray(tx.accountData) ? tx.accountData.slice(0, 80).map(x => String(x.account || "").slice(0, 100)).filter(Boolean) : [];
  return {
    signature,
    blockTime: Number.isFinite(Number(tx.timestamp)) ? Number(tx.timestamp) : (Number.isFinite(Number(tx.blockTime)) ? Number(tx.blockTime) : null),
    type: String(tx.type || tx.transactionType || "UNKNOWN").slice(0, 64),
    feePayer: String(tx.feePayer || tx.accountData?.[0]?.account || "").slice(0, 100),
    tokenTransfers,
    nativeTransfers,
    accountKeys,
    receivedAt
  };
}

async function onchainStatus(env) {
  try {
    const r = await env.DB.prepare("SELECT COUNT(*) AS events, COUNT(DISTINCT fee_payer) AS fee_payers, MAX(block_time) AS latest_block_time, MAX(received_at) AS latest_received_at FROM onchain_events").first();
    return { ok: true, configured: !!env.HELIUS_WEBHOOK_SECRET, source: "HELIUS_WEBHOOK", ...r };
  } catch (e) {
    return { ok: false, configured: !!env.HELIUS_WEBHOOK_SECRET, source: "HELIUS_WEBHOOK", error: "Migration 0004 belum diterapkan" };
  }
}

async function ingestHelius(request, env) {
  if (!env.HELIUS_WEBHOOK_SECRET) return json({ ok: false, error: "HELIUS_WEBHOOK_SECRET belum dikonfigurasi" }, 503);
  const auth = request.headers.get("authorization") || request.headers.get("x-helius-secret") || "";
  if (!safeEqual(auth, String(env.HELIUS_WEBHOOK_SECRET))) return json({ ok: false, error: "Unauthorized" }, 401);
  const declared = Number(request.headers.get("content-length") || 0);
  if (declared > 1_000_000) return json({ ok: false, error: "Payload terlalu besar" }, 413);
  let raw;
  try { raw = await request.text(); } catch { return json({ ok: false, error: "Payload tidak terbaca" }, 400); }
  if (raw.length > 1_000_000) return json({ ok: false, error: "Payload terlalu besar" }, 413);
  let body;
  try { body = JSON.parse(raw); } catch { return json({ ok: false, error: "JSON tidak valid" }, 400); }
  const items = Array.isArray(body) ? body.slice(0, 50) : [body];
  const receivedAt = new Date().toISOString();
  const rows = items.map(x => pickOnchainEvent(x, receivedAt)).filter(Boolean);
  if (!rows.length) return json({ ok: true, received: items.length, accepted: 0, inserted: 0 });
  try {
    const stmts = rows.map(x => env.DB.prepare(
      "INSERT OR IGNORE INTO onchain_events(signature,block_time,event_type,fee_payer,source,token_transfers_json,native_transfers_json,account_keys_json,received_at) VALUES(?,?,?,?,?,?,?,?,?)"
    ).bind(x.signature, x.blockTime, x.type, x.feePayer, "helius", JSON.stringify(x.tokenTransfers), JSON.stringify(x.nativeTransfers), JSON.stringify(x.accountKeys), x.receivedAt));
    const results = await env.DB.batch(stmts);
    const inserted = results.reduce((sum, r) => sum + Number(r.meta?.changes || 0), 0);
    return json({ ok: true, received: items.length, accepted: rows.length, inserted, duplicates: rows.length - inserted });
  } catch (e) {
    return json({ ok: false, error: "Database ingest gagal: " + String(e.message || e).slice(0, 160) }, 503);
  }
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export default {
  async scheduled(event, env, ctx) {
    ctx.waitUntil(processCycle(env));
  },
  async fetch(request, env, ctx) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204 }); // tanpa CORS: hanya dashboard sendiri yang boleh memanggil
    const u = new URL(request.url);

    if (u.pathname === "/api/onchain/helius" && request.method === "POST") {
      return ingestHelius(request, env);
    }
    if (u.pathname === "/api/onchain/intelligence" && request.method === "GET") {
      try { return json(await buildOnchainIntelligence(env)); }
      catch (e) { return json({ ok: false, error: "On-chain intelligence unavailable: " + String(e.message || e).slice(0, 160) }, 503); }
    }
    if (u.pathname === "/api/onchain/status" && request.method === "GET") {
      return json(await onchainStatus(env));
    }
    if (u.pathname === "/api/health") {
      return json({ ok: true, service: "Human Greed Hunter AI", mode: "PAPER_ONLY", version: "0.5.0", serverEngine: true, strategy: "SOLANA_AGENTIC_PAPER", liveTrading: false });
    }
    if (u.pathname === "/api/scan" && request.method === "GET") {
      try { return json(await scan()); } catch (e) { return json({ ok: false, error: e.message, candidates: [] }, 502); }
    }
    if (u.pathname === "/api/agents" && request.method === "GET") {
      try {
        const result = await scan();
        return json({ ok: true, mode: "PAPER_ONLY", engine: "MULTI_AGENT", market: result.market,
          candidates: result.candidates.slice(0, 20),
          agents: ["Market Regime", "Momentum", "Order Flow", "Liquidity", "Security & Risk", "Consensus"] });
      } catch (e) { return json({ ok: false, error: e.message, market: { regime: "UNKNOWN" }, candidates: [] }, 502); }
    }
    if (u.pathname === "/api/signals" && request.method === "GET") {
      try { return json(await signalReport(env)); }
      catch (e) { return json({ ok: false, error: "Signal database not ready: " + e.message }, 503); }
    }
    if (u.pathname === "/api/report" && request.method === "GET") {
      try { return json(await buildReport(env)); } catch (e) { return json({ ok: false, error: "Database not ready: " + e.message }, 503); }
    }
    if (u.pathname === "/api/engine") {
      try {
        await ensureState(env);
        if (request.method === "GET") return json({ ok: true, ...(await state(env)) });
        if (request.method === "POST") {
          if (!env.ADMIN_KEY) return json({ ok: false, error: "ADMIN_KEY belum diset di Cloudflare (Settings > Variables and Secrets)" }, 403);
          if (!safeEqual(request.headers.get("x-admin-key") || "", String(env.ADMIN_KEY))) return json({ ok: false, error: "Kunci admin salah" }, 401);
          let body;
          try { body = await request.json(); } catch (e) { return json({ ok: false, error: "Body harus JSON" }, 400); }
          const action = body && body.action;
          if (action === "start") {
            await env.DB.prepare("UPDATE engine_state SET running=1,last_error=NULL WHERE id=1").run();
            ctx.waitUntil(processCycle(env));
          } else if (action === "stop") {
            await env.DB.prepare("UPDATE engine_state SET running=0 WHERE id=1").run();
          } else if (action === "reset") {
            await env.DB.batch([
              env.DB.prepare("DELETE FROM paper_positions"),
              env.DB.prepare("DELETE FROM paper_trades"),
              env.DB.prepare("DELETE FROM paper_orders"),
              env.DB.prepare("DELETE FROM paper_seen"),
              env.DB.prepare("UPDATE engine_state SET balance=?,realized=0,daily_loss=0,day=?,last_scan=NULL,last_error=NULL,lock_until=NULL WHERE id=1")
                .bind(START_BALANCE, new Date().toISOString().slice(0, 10))
            ]);
          } else return json({ ok: false, error: "Action must be start, stop or reset" }, 400);
          return json({ ok: true, ...(await state(env)) });
        }
        return json({ ok: false, error: "Method not allowed" }, 405);
      } catch (e) {
        return json({ ok: false, error: "Database not ready: " + e.message }, 503);
      }
    }
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return json({ ok: false, error: "Not found" }, 404);
  }
};

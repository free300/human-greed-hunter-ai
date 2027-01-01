// Bounded summaries of Helius observations. These are heuristics, not wallet attribution.
const safeParse = value => { try { const x=JSON.parse(value || "[]"); return Array.isArray(x) ? x : []; } catch { return []; } };

export async function buildOnchainIntelligence(env) {
  const result = await env.DB.prepare(
    "SELECT signature,block_time,event_type,fee_payer,token_transfers_json,native_transfers_json,received_at FROM onchain_events ORDER BY COALESCE(block_time,0) DESC LIMIT 500"
  ).all();
  const events = result.results || [];
  const payers = new Map(), mints = new Map(), edges = new Map();
  let transferCount = 0;
  for (const event of events) {
    const payer = String(event.fee_payer || "");
    if (payer) payers.set(payer, (payers.get(payer) || 0) + 1);
    for (const transfer of safeParse(event.token_transfers_json)) {
      transferCount++;
      const mint = String(transfer.mint || "");
      if (mint) mints.set(mint, (mints.get(mint) || 0) + 1);
      const from = String(transfer.from || ""), to = String(transfer.to || "");
      if (from && to) {
        const key = from + "=>" + to;
        edges.set(key, (edges.get(key) || 0) + 1);
      }
    }
  }
  const top = (map, key, limit=20) => [...map.entries()]
    .sort((a,b)=>b[1]-a[1]).slice(0,limit).map(([value,count])=>({[key]:value,count}));
  return {
    ok:true, mode:"OBSERVATION_ONLY", coverage:"LATEST_500_STORED_HELIUS_EVENTS",
    sampleEvents:events.length, totalStoredEventsMayBeHigher:events.length===500,
    uniqueFeePayers:payers.size, tokenTransferObservations:transferCount,
    topFeePayers:top(payers,"address"), topTokenMints:top(mints,"mint"),
    repeatedTransferEdges:top(edges,"edge",20),
    latestReceivedAt:events.reduce((latest,e)=>e.received_at && e.received_at>latest ? e.received_at : latest,"") || null,
    caveats:[
      "Only events delivered to this webhook are included; this is not full-chain coverage.",
      "A fee payer is not necessarily the token owner or beneficial controller.",
      "Repeated transfers are leads for review, not proof of coordination or fraud.",
      "No trade decisions or blockchain transactions are triggered by this endpoint."
    ]
  };
}

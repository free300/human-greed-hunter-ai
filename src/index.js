const CORS={"access-control-allow-origin":"*","access-control-allow-methods":"GET,OPTIONS","access-control-allow-headers":"Content-Type"};
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{...CORS,"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
async function get(url){const r=await fetch(url,{headers:{accept:"application/json"},signal:AbortSignal.timeout(9000)});if(!r.ok)throw Error("Upstream HTTP "+r.status);return r.json()}
async function security(chain,address){
 try{
  if(chain==="solana"){const d=await get("https://api.rugcheck.xyz/v1/tokens/"+encodeURIComponent(address)+"/report/summary");const risks=Array.isArray(d.risks)?d.risks:[];const bad=risks.some(x=>["danger","critical","high"].includes(String(x.level||x.severity||"").toLowerCase()));return {status:bad?"RISK":Array.isArray(d.risks)?"SAFE":"UNKNOWN",source:"RugCheck",notes:risks.slice(0,3).map(x=>x.name||x.description||x.level)}}
  const id=({ethereum:"1",base:"8453",bsc:"56"})[chain];if(!id)return {status:"UNKNOWN",source:"none",notes:[]};
  const d=await get("https://api.gopluslabs.io/api/v1/token_security/"+id+"?contract_addresses="+encodeURIComponent(address));const t=d.result&&d.result[address.toLowerCase()];if(!t)return {status:"UNKNOWN",source:"GoPlus",notes:[]};
  const flags=["is_honeypot","is_mintable","cannot_sell_all","owner_change_balance"];const bad=flags.filter(k=>t[k]==="1");return {status:bad.length?"RISK":"SAFE",source:"GoPlus",notes:bad};
 }catch(e){return {status:"UNKNOWN",source:chain==="solana"?"RugCheck":"GoPlus",notes:[e.message]}}
}
async function scan(){
 const urls=["https://api.dexscreener.com/token-boosts/latest/v1","https://api.dexscreener.com/token-boosts/top/v1","https://api.dexscreener.com/token-profiles/latest/v1"];
 const batches=await Promise.allSettled(urls.map(get)),found=new Map(),allowed=new Set(["solana","ethereum","base","bsc"]);
 for(const b of batches)if(b.status==="fulfilled"&&Array.isArray(b.value))for(const x of b.value){const chain=String(x.chainId||"").toLowerCase();if(allowed.has(chain)&&x.tokenAddress)found.set(chain+":"+x.tokenAddress,{chain,address:x.tokenAddress})}
 const candidates=[];
 for(const item of [...found.values()].slice(0,20)){try{
  const d=await get("https://api.dexscreener.com/latest/dex/tokens/"+encodeURIComponent(item.address));
  const pairs=(d.pairs||[]).filter(p=>String(p.chainId).toLowerCase()===item.chain).sort((a,b)=>Number(b.liquidity?.usd||0)-Number(a.liquidity?.usd||0));const p=pairs[0];if(!p)continue;
  const liq=Number(p.liquidity?.usd||0),vol=Number(p.volume?.h24||0),tx=Number(p.txns?.h24?.buys||0)+Number(p.txns?.h24?.sells||0),change=Number(p.priceChange?.h24||0),sec=await security(item.chain,item.address);
  let score=Math.min(25,Math.max(0,change)*1.25)+Math.min(25,Math.log10(Math.max(1,vol))*4)+Math.min(25,Math.log10(Math.max(1,liq))*4)+Math.min(15,tx/20);score=Math.max(0,Math.min(100,Math.round(score+(sec.status==="RISK"?-40:0))));
  candidates.push({chain:item.chain,address:item.address,name:p.baseToken?.name||"Unknown",symbol:p.baseToken?.symbol||"???",url:p.url,priceUsd:Number(p.priceUsd||0),liquidityUsd:Math.round(liq),volume24hUsd:Math.round(vol),txns24h:tx,change24h:Number(change.toFixed(2)),score,security:sec});
 }catch(e){}}
 candidates.sort((a,b)=>b.score-a.score);return {ok:true,scannedAt:new Date().toISOString(),candidates:candidates.slice(0,20)};
}
export default {async fetch(request,env){
 if(request.method==="OPTIONS")return new Response(null,{headers:CORS});
 const u=new URL(request.url);
 if(u.pathname==="/api/health")return json({ok:true,service:"Human Greed Hunter AI",mode:"PAPER_ONLY",version:"0.1.0"});
 if(u.pathname==="/api/scan"){try{return json(await scan())}catch(e){return json({ok:false,error:e.message,candidates:[]},502)}}
 if(env.ASSETS)return env.ASSETS.fetch(request);
 return json({ok:false,error:"Not found"},404);
}};
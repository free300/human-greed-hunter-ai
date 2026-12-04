const CORS={"access-control-allow-origin":"*","access-control-allow-methods":"GET,POST,OPTIONS","access-control-allow-headers":"Content-Type"};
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
async function state(env){
 const r=await env.DB.prepare("SELECT * FROM engine_state WHERE id=1").first();
 if(!r)return {running:false,balance:50,realized:0,loss:0,positions:[],history:[],last_scan:null,last_error:null};
 const [p,h]=await Promise.all([
  env.DB.prepare("SELECT * FROM paper_positions ORDER BY opened_at DESC").all(),
  env.DB.prepare("SELECT * FROM paper_trades ORDER BY closed_at DESC LIMIT 30").all()
 ]);
 return {running:!!r.running,balance:r.balance,realized:r.realized,loss:r.daily_loss,day:r.day,positions:p.results||[],history:h.results||[],last_scan:r.last_scan,last_error:r.last_error};
}
async function ensureState(env){
 await env.DB.prepare("INSERT OR IGNORE INTO engine_state(id,running,balance,realized,daily_loss,day) VALUES(1,0,50,0,0,?)").bind(new Date().toISOString().slice(0,10)).run();
}
async function processCycle(env){
 await ensureState(env);
 const control=await env.DB.prepare("SELECT * FROM engine_state WHERE id=1").first();
 if(!control?.running)return;
 const day=new Date().toISOString().slice(0,10);
 if(control.day!==day)await env.DB.prepare("UPDATE engine_state SET day=?,daily_loss=0 WHERE id=1").bind(day).run();
 try{
  const result=await scan(),candidates=result.candidates||[];
  const open=await env.DB.prepare("SELECT * FROM paper_positions").all();
  let balance=Number((await env.DB.prepare("SELECT balance FROM engine_state WHERE id=1").first()).balance);
  for(const p of open.results||[]){
   const c=candidates.find(x=>x.chain===p.chain&&x.address===p.address);if(!c||!c.priceUsd)continue;
   const move=c.priceUsd/Number(p.entry_price)-1;
   if(move<=-.12||move>=.25){
    const proceeds=Number(p.units)*c.priceUsd,profit=proceeds-Number(p.stake),reason=move<=-.12?"STOP LOSS":"TAKE PROFIT";
    balance+=proceeds;
    await env.DB.batch([
     env.DB.prepare("INSERT INTO paper_trades(chain,address,symbol,entry_price,exit_price,stake,pnl,reason,closed_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(p.chain,p.address,p.symbol,p.entry_price,c.priceUsd,p.stake,profit,reason,new Date().toISOString()),
     env.DB.prepare("DELETE FROM paper_positions WHERE id=?").bind(p.id),
     env.DB.prepare("UPDATE engine_state SET balance=?,realized=realized+?,daily_loss=daily_loss+? WHERE id=1").bind(balance,profit,profit<0?-profit:0)
    ]);
   }else await env.DB.prepare("UPDATE paper_positions SET last_price=?,updated_at=? WHERE id=?").bind(c.priceUsd,new Date().toISOString(),p.id).run();
  }
  const fresh=await env.DB.prepare("SELECT * FROM engine_state WHERE id=1").first();
  const positions=await env.DB.prepare("SELECT chain,address FROM paper_positions").all();
  const active=new Set((positions.results||[]).map(p=>p.chain+":"+p.address));
  const eligible=candidates.filter(c=>c.score>=68&&c.security?.status==="SAFE"&&c.liquidityUsd>=20000&&c.volume24hUsd>=30000&&c.txns24h>=50&&c.priceUsd>0&&!active.has(c.chain+":"+c.address));
  for(const c of eligible){
   const current=await env.DB.prepare("SELECT * FROM engine_state WHERE id=1").first();
   const count=await env.DB.prepare("SELECT COUNT(*) AS n FROM paper_positions").first();
   if(Number(count.n)>=3||Number(current.balance)<5||Number(current.daily_loss)>=5)break;
   const seen=await env.DB.prepare("SELECT token_key FROM paper_seen WHERE token_key=?").bind(c.chain+":"+c.address).first();
   if(seen)continue;
   const now=new Date().toISOString();
   await env.DB.batch([
    env.DB.prepare("INSERT INTO paper_positions(chain,address,symbol,entry_price,last_price,units,stake,opened_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)").bind(c.chain,c.address,c.symbol,c.priceUsd,c.priceUsd,5/c.priceUsd,5,now,now),
    env.DB.prepare("INSERT OR IGNORE INTO paper_seen(token_key,first_seen) VALUES(?,?)").bind(c.chain+":"+c.address,now),
    env.DB.prepare("UPDATE engine_state SET balance=balance-5 WHERE id=1")
   ]);
   active.add(c.chain+":"+c.address);
  }
  await env.DB.prepare("UPDATE engine_state SET last_scan=?,last_error=NULL WHERE id=1").bind(result.scannedAt).run();
 }catch(e){await env.DB.prepare("UPDATE engine_state SET last_error=? WHERE id=1").bind(String(e.message||e).slice(0,500)).run()}
}
export default {
 async scheduled(event,env,ctx){ctx.waitUntil(processCycle(env))},
 async fetch(request,env,ctx){
  if(request.method==="OPTIONS")return new Response(null,{headers:CORS});
  const u=new URL(request.url);
  if(u.pathname==="/api/health")return json({ok:true,service:"Human Greed Hunter AI",mode:"PAPER_ONLY",version:"0.2.0",serverEngine:true});
  if(u.pathname==="/api/scan"&&request.method==="GET"){try{return json(await scan())}catch(e){return json({ok:false,error:e.message,candidates:[]},502)}}
  if(u.pathname==="/api/engine"){
   try{
    await ensureState(env);
    if(request.method==="GET")return json({ok:true,...await state(env)});
    if(request.method==="POST"){
     const body=await request.json(),action=body.action;
     if(action==="start"){await env.DB.prepare("UPDATE engine_state SET running=1,last_error=NULL WHERE id=1").run();ctx.waitUntil(processCycle(env));}
     else if(action==="stop")await env.DB.prepare("UPDATE engine_state SET running=0 WHERE id=1").run();
     else if(action==="reset"){
      await env.DB.batch([
       env.DB.prepare("DELETE FROM paper_positions"),env.DB.prepare("DELETE FROM paper_trades"),env.DB.prepare("DELETE FROM paper_seen"),
       env.DB.prepare("UPDATE engine_state SET running=0,balance=50,realized=0,daily_loss=0,day=?,last_scan=NULL,last_error=NULL WHERE id=1").bind(new Date().toISOString().slice(0,10))
      ]);
     }else return json({ok:false,error:"Action must be start, stop or reset"},400);
     return json({ok:true,...await state(env)});
    }
    return json({ok:false,error:"Method not allowed"},405);
   }catch(e){return json({ok:false,error:"Database not ready: "+e.message},503)}
  }
  if(env.ASSETS)return env.ASSETS.fetch(request);
  return json({ok:false,error:"Not found"},404);
 }
};

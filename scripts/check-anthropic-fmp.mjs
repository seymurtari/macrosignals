// Run only in a local or authorized private environment. No writes; no raw prices,
// statement data, key, request URL, or provider response body is printed.
import {readFile} from 'node:fs/promises';
import {createFmpKpis} from '../core/fmp-kpis.mjs';
const key=process.env.FMP_API_KEY||'';
if(!key.trim()){
 console.error('FMP_API_KEY is not configured. Set it privately in the environment; do not paste it into a command, chat or repository.');
 process.exitCode=2;
}else{
 const catalogue=JSON.parse(await readFile(new URL('../data/catalogue.json',import.meta.url)));
 const defs=catalogue.filter(d=>d.adapter==='fmp'&&d.symbol==='ANT');
 const client=createFmpKpis({apiKey:key});
 const failure=e=>{
  const m=String(e?.message||'');
  if(/identity not verified/.test(m))return 'identity_unverified';
  if(/not configured|rejected the API key/.test(m))return 'invalid_or_missing_key';
  if(/rate|allowance|pause/.test(m))return 'rate_limited_or_paused';
  if(/restricted/.test(m))return 'restricted';
  if(/No valid dated rows|No valid future/.test(m))return 'no_valid_rows';
  if(/entitled dataset|invalid JSON|too large/.test(m))return 'unexpected_payload';
  return 'unavailable';
 };
 const report={checkedAt:new Date().toISOString(),identity:null,metrics:[],notes:['Starter plan eligibility is not live symbol coverage.','No raw observations or secrets are printed.','An EPS revision needs a second daily snapshot in MacroSignals; this read-only probe does not persist snapshots.','This test does not establish display or storage rights.']};
 try{report.identity={status:'verified',...await client.verifyAntIdentity()};}
 catch(e){report.identity={status:failure(e)};}
 if(report.identity.status==='verified'){
  for(const def of defs){
   try{const s=await client.fetchMetric(def);report.metrics.push({id:def.id,status:s.coverageStatus,count:s.observations.length,firstDate:s.observations[0]?.date||null,lastDate:s.observations.at(-1)?.date||null});}
   catch(e){report.metrics.push({id:def.id,status:failure(e),count:0,firstDate:null,lastDate:null});}
  }
 }
 console.log(JSON.stringify(report,null,2));
 if(!report.metrics.some(m=>m.status==='available'))process.exitCode=1;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {createApp} from '../web/server.mjs';
import {CDS_ID,fetchTurkeyCds} from '../core/turkey-cds.mjs';
import {createFmpKpis} from '../core/fmp-kpis.mjs';
import {fetchValuation,TESTFOLIO_URL,PE_URL,GURUFOCUS_PE_API,GURUFOCUS_PE_URL} from '../core/valuations.mjs';
import {today} from '../core/series.mjs';
const catalogue=JSON.parse(await readFile(new URL('../data/catalogue.json',import.meta.url)));
const def=id=>catalogue.find(k=>k.id===id);
const basket='fmp-basket-breadth';
const heading='<h2>28.12.2026</h2><h1>Günlük Bülten</h1>';
const link='<a href="/gunluk-bulten--5359">report</a>';
const bulletin=heading+'<p>Türkiye 5 yıl vadeli CDS primleri 280 baz puan civarında.</p>';
const secret='fixture-key-must-stay-private';
const prices=symbol=>Array.from({length:202},(_,i)=>({symbol,date:new Date(Date.parse('2025-01-01')+i*86400000).toISOString().slice(0,10),price:symbol==='BRK-A'?100+i:100}));
const auth='test-only-private-refresh-fixture';
async function host(t,fetcher,cache={},autoRefresh=false,selected=['11',CDS_ID],guruFocusKey=secret){
 const writes=[];
 let state={mode:'latest',autoRefresh,selected};
 const store={snapshot:async()=>structuredClone({state,cache}),warnings:[],
   update:async p=>(state={...state,...p}),putSeries:async(id,s)=>{writes.push(id);cache[id]=s;},close:async()=>{}};
 const app=await createApp({env:{APP_PASSWORD:auth,FMP_API_KEY:secret,GURUFOCUS_API_KEY:guruFocusKey},store,fetcher});
 await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
 t.after(()=>app.close());
 const origin='http://127.0.0.1:'+app.server.address().port;
 const login=await fetch(origin+'/login',{method:'POST',headers:{Origin:origin},body:new URLSearchParams({password:auth}),redirect:'manual'});
 const Cookie=login.headers.get('set-cookie').split(';')[0];
 const call=async(name,arg=null)=>(await fetch(origin+'/api/'+name,{method:'POST',
   headers:{Cookie,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(arg)})).json();
 return {call,diagnostics:async()=>(await fetch(origin+'/api/diagnostics/kpis',{headers:{Cookie}})).json(),refresh:id=>call('refresh-one',{id}),cache,writes};
}
test('Manual and scheduled CDS and Treasury refreshes wait for one provider result and one write each',async t=>{
 const cds=Promise.withResolvers(),treasury=Promise.withResolvers();
 const start=Promise.withResolvers(),next=Promise.withResolvers();
 let calls=0,curves=0;
 const app=await host(t,async url=>{
  if(url.includes('tum-bultenler')){calls++;start.resolve();await cds.promise;return new Response(link);}
  if(url.includes('gunluk-bulten--'))return new Response(bulletin);
  if(url.includes('treasury.gov')){
   curves++;next.resolve();await treasury.promise;
   return new Response('<feed><entry><m:properties><d:NEW_DATE>'+today()+'</d:NEW_DATE><d:BC_10YEAR>5.04</d:BC_10YEAR></m:properties></entry></feed>');
  }
  return new Response('observation_date,DGS10\n2025-01-02,4.20\n');
 },{market:{historyQuality:'import-revised'},recession:{historyQuality:'import-revised'},
   [CDS_ID]:{source:'Tacirler Yatırım · daily bulletin',observations:[{date:'2026-12-08',value:293}]}},true);
 const started=async p=>{await Promise.race([p,delay(2000,false,{ref:false}).then(()=>assert.fail('background refresh not started'))]);};
 await app.call('bootstrap');
 await started(start.promise);
 const first=app.refresh(CDS_ID);await delay(40);cds.resolve();
 const a=await first;
 assert.equal(a.ok,true,a.error);
 assert.deepEqual(a.result.observations.map(p=>p.value),[293,280]);
 assert.equal(a.result.observations.at(-1).approximate,true);
 await started(next.promise);
 const second=app.refresh('11');await delay(40);treasury.resolve();
 const b=await second;
 assert.equal(b.ok,true,b.error);
 assert.equal(b.result.observations.at(-1).value,5.04);
 assert.equal(calls,1);assert.ok(curves>=1&&curves<=2);
 assert.deepEqual(app.writes,[CDS_ID,'11']);
});
test('Concurrent errors reach both callers, leave the cache intact and permit a later retry',async t=>{
 const gate=Promise.withResolvers();let denied=true,calls=0;
 const app=await host(t,async url=>{
   if(url.includes('tum-bultenler')){calls++;await gate.promise;return denied?new Response(secret,{status:403}):new Response(link);}
   return new Response(bulletin);
 },{[CDS_ID]:{observations:[{date:'2026-12-08',value:293}]}});
 const pending=Promise.all([app.refresh(CDS_ID),app.refresh(CDS_ID)]);
 await delay(60);gate.resolve();
 const [a,b]=await pending;
 assert.equal(a.ok,false);assert.match(a.error,/403/);assert.deepEqual(a,b);
 assert.equal(calls,1);assert.deepEqual(app.writes,[]);assert.equal(app.cache[CDS_ID].observations[0].value,293);
 denied=false;assert.equal((await app.refresh(CDS_ID)).ok,true);assert.equal(calls,2);
});
test('Dedicated CDS directory recovers a missed bulletin without following untrusted links',async()=>{
 const seen=[];
 const result=await fetchTurkeyCds(def(CDS_ID),{fetcher:async url=>{
   seen.push(url);
   if(url.includes('tum-bultenler'))return new Response('no current entries');
   if(url.endsWith('/gunluk-bulten'))return new Response('<a href="https://example.invalid/gunluk-bulten--1">x</a><a href = "/gunluk-bulten--5359?ref=daily">x</a>'+link);
   return new Response(bulletin);
 }});
 assert.equal(seen.length,3);assert.equal(seen.at(-1),'https://tacirler.com.tr/gunluk-bulten--5359');
 assert.equal(result.observations.at(-1).date,'2026-12-28');
});
const getPE=(opts={})=>fetchValuation(def('51'),{guruFocusApiKey:secret,...opts});
test('P/E uses the authenticated API without webpage fallback, and sanitizes failures',async()=>{
 for(const status of [401,403,404,429,503]){
  let calls=0;
  await assert.rejects(getPE({fetcher:async(url,options)=>{calls++;assert.equal(url,GURUFOCUS_PE_API);assert.equal(options.headers.Authorization,secret);assert.equal(options.redirect,'error');return new Response(secret,{status});}}),
   e=>e.message.includes(String(status))&&!e.message.includes(secret));
  assert.equal(calls,1);
 }
 await assert.rejects(getPE({fetcher:async()=>{throw Error(secret);}}),e=>/unreachable/.test(e.message)&&!e.message.includes(secret));
});
test('P/E never requests data without a key, on cancellation, or for imported histories',async()=>{
 const fetcher=async()=>assert.fail('unexpected request');
 await assert.rejects(getPE({fetcher,signal:AbortSignal.abort()}),/cancelled/);
 await assert.rejects(getPE({fetcher,previousSeries:{historyQuality:'import-revised'}}),/Imported/);
 await assert.rejects(getPE({fetcher,guruFocusApiKey:''}),/GURUFOCUS_API_KEY/);
});
test('Full EOD close restores the exact restricted symbol without changing the six-name denominator',async()=>{
 const calls=[];
 const c=createFmpKpis({apiKey:secret,fetcher:async(url,options)=>{
  const u=new URL(url),symbol=u.searchParams.get('symbol');calls.push([u.pathname,symbol]);
  assert.equal(options.headers.apikey,secret);assert.equal(options.redirect,'error');assert.ok(!url.includes(secret));
  if(symbol!=='BRK-A')return Response.json(prices(symbol));
  if(u.pathname.endsWith('/light'))return new Response(secret,{status:402});
  return Response.json(prices(symbol).map(({date,price})=>({symbol,date,close:price,adjClose:0})));
 }});
 const series=await c.fetchMetric(def(basket));
 assert.equal(calls.length,7);assert.deepEqual(calls.at(-1),['/stable/historical-price-eod/full','BRK-A']);
 assert.equal(series.observations.length,3);assert.equal(series.observations.at(-1).value,100/6);
 assert.match(series.coverageNote,/Full EOD close used for BRK\.A/);
});
test('Denied basket names are visible without keys, partial readings or false retrieval times',async t=>{
 const old={historyQuality:'latest-revised',observations:[{date:'2026-12-21',value:50}],retrievedAt:'2026-12-22T02:00:00Z'};
 const app=await host(t,async url=>{
   const symbol=new URL(url).searchParams.get('symbol');
   return ['TSM','ASML'].includes(symbol)?new Response(secret,{status:403}):Response.json(prices(symbol));
 },{[basket]:old});
 const reply=await app.refresh(basket);
 assert.equal(reply.ok,false);assert.match(reply.error,/ASML, TSM/);
 assert.ok(!JSON.stringify([reply,app.cache]).includes(secret));
 assert.deepEqual(app.cache[basket].observations,old.observations);
 assert.equal(app.cache[basket].retrievedAt,old.retrievedAt);
 assert.equal(app.cache[basket].coverageStatus,'unavailable');
});
test('An unsuccessful price request can recover in five minutes while successful members are reused',async()=>{
 let clock=Date.now(),calls=0,down=true;
 const c=createFmpKpis({apiKey:secret,now:()=>clock,fetcher:async url=>{
   calls++;const symbol=new URL(url).searchParams.get('symbol');
   return down&&symbol==='TSM'?new Response('',{status:403}):Response.json(prices(symbol));
 }});
 await assert.rejects(c.fetchMetric(def(basket)),/restricted for TSM/);
 down=false;await assert.rejects(c.fetchMetric(def(basket)),/restricted/);
 assert.equal(calls,7);clock+=300001;
 assert.equal((await c.fetchMetric(def(basket))).observations.length,3);assert.equal(calls,8);
});
test('FMP Full EOD rejects different share classes and omits credentials from transport errors',async()=>{
 const c=createFmpKpis({apiKey:secret,fetcher:async url=>{
  const u=new URL(url),symbol=u.searchParams.get('symbol');
  if(symbol!=='BRK-A')return Response.json(prices(symbol));
  if(u.pathname.endsWith('/light'))return new Response('',{status:403});
  return Response.json(prices('BRK-B').map(p=>({...p,close:p.price})));
 }});
 await assert.rejects(c.fetchMetric(def(basket)),/No valid/);
 const rejected=createFmpKpis({apiKey:secret,fetcher:async()=>{throw Error('FMP '+secret);}});
 await assert.rejects(rejected.fetchMetric(def(basket)),e=>e.message==='FMP network request failed.');
});

test('FMP Light maps BRK.A to BRK-A and never accepts Class B prices',async()=>{
 const calls=[];
 const c=createFmpKpis({apiKey:secret,fetcher:async url=>{
  const symbol=new URL(url).searchParams.get('symbol');
  calls.push(symbol);
  return Response.json(symbol==='BRK-A'?[...prices('BRK-B'),...prices(symbol)]:prices(symbol));
 }});
 const series=await c.fetchMetric(def(basket));
 assert.deepEqual(calls,['AAPL','NVDA','GOOG','BRK-A','ASML','TSM']);
 assert.equal(series.observations.at(-1).value,100/6);
 assert.match(series.coverageNote,/GOOG, BRK[.]A, ASML/);
 assert.equal(series.missing,202);
});

const lastWeekday=(days=0)=>{
 const day=new Date(Date.now()-days*86400000);
 while([0,6].includes(day.getUTCDay()))day.setUTCDate(day.getUTCDate()-1);
 return day;
};
const quoteDate=lastWeekday(1).toISOString().slice(0,10);
const primaryPE=(day=quoteDate,value=24.691)=>({id:57,indicator:'S&P 500 PE Ratio',data:[
 {date:'2024-01-02',value:20.1},{date:day,value}]});
test('GuruFocus migration retains original monthly and estimate history, including a same-date collision',async()=>{
 const old={sourceUrl:TESTFOLIO_URL,source:'Testfolio · trailing reported earnings',historyQuality:'latest-revised',observations:[
  {date:'2024-01-01',value:22},{date:quoteDate,value:24.59,estimate:true,approximate:true,sourceUrl:TESTFOLIO_URL}]};
 const before=structuredClone(old);
 const run=previousSeries=>getPE({previousSeries,fetcher:async(url,opts)=>{
  assert.equal(url,GURUFOCUS_PE_API);assert.equal(opts.headers.Authorization,secret);assert.ok(!url.includes(secret));
  return Response.json(primaryPE());
 }});
 const result=await run(old);
 assert.equal(result.sourceUrl,GURUFOCUS_PE_URL);
 assert.match(result.latestSource,/GuruFocus/);
 assert.match(result.source,/Legacy/);
 assert.deepEqual(result.peLegacyObservations,before.observations);
 assert.deepEqual(result.observations,[before.observations[0],{date:quoteDate,value:24.691,sourceUrl:GURUFOCUS_PE_URL,valuationBasis:'daily-trailing'}]);
 assert.deepEqual(old,before);
 assert.deepEqual((await run(result)).peLegacyObservations,before.observations);
 assert.deepEqual((await run(result)).observations,result.observations);
});
test('GuruFocus preserves prior-month estimate as a separate archive and appends later daily readings',async()=>{
 const last=lastWeekday(1),previous=new Date(last);previous.setUTCMonth(previous.getUTCMonth()-1);previous.setUTCDate(1);
 const date=previous.toISOString().slice(0,10);
 const old={historyQuality:'latest-revised',observations:[{date,value:23,estimate:true,sourceUrl:TESTFOLIO_URL}]};
 const payload={...primaryPE(),data:[{date,value:24},...primaryPE().data.filter(p=>p.date>date)]};
 const got=await getPE({previousSeries:old,fetcher:async()=>Response.json(payload)});
 assert.equal(got.observations[0].value,24);assert.equal(got.peLegacyObservations[0].value,23);
 assert.equal(got.observations.at(-1).value,24.691);
});
test('Reject mislabeled, duplicate, stale, malformed or regressing P/E and retain the cache',async()=>{
 const old={historyQuality:'latest-revised',sourceUrl:TESTFOLIO_URL,observations:[{date:quoteDate,value:23}]};
 const before=structuredClone(old),valid=primaryPE();
 for(const payload of [{...valid,indicator:'S&P 500 PE Ratio with Forward Estimate'},{...valid,id:6061},
  {...valid,data:[...valid.data,valid.data.at(-1)]},primaryPE(quoteDate,-4),primaryPE(quoteDate,'25%'),
  primaryPE(lastWeekday(12).toISOString().slice(0,10)),primaryPE(lastWeekday(4).toISOString().slice(0,10)),
  primaryPE(new Date(Date.now()+86400000).toISOString().slice(0,10)),{...valid,data:[]}]) {
  await assert.rejects(getPE({previousSeries:old,fetcher:async()=>Response.json(payload)}),/GuruFocus/);
  assert.deepEqual(old,before);
 }
});
test('Authenticated bootstrap triggers selected P/E without manual refresh and diagnostics identify the actual provider',async t=>{
 const old={historyQuality:'latest-revised',sourceUrl:PE_URL,retrievedAt:'2024-01-02T00:00:00Z',observations:[{date:'2024-01-01',value:20}]};
 let calls=0;
 const app=await host(t,async(url,opts)=>{assert.equal(url,GURUFOCUS_PE_API);assert.equal(opts.headers.Authorization,secret);calls++;return Response.json(primaryPE());},
  {'51':old,[CDS_ID]:{retrievedAt:new Date().toISOString()}},true,['51']);
 const boot=await app.call('bootstrap');
 assert.equal(boot.result.cache['51'].refreshMode,'automatic');
 assert.equal(boot.result.cache['51'].observations.at(-1).value,24.691);
 assert.deepEqual(app.writes,['51']);
 const record=(await app.diagnostics()).result.kpis.find(k=>k.id==='51');
 assert.equal(record.refreshMode,'automatic');assert.equal(record.value,24.691);assert.equal(record.sourceUrl,GURUFOCUS_PE_URL);assert.match(record.source,/GuruFocus/);
 assert.equal(record.observationDate,quoteDate);
 assert.ok(!JSON.stringify(boot).includes(secret));
 assert.match((await app.call('export-series','51-legacy')).result,/2024-01-01,20/);
 await app.call('bootstrap');await delay(40);assert.equal(calls,1);
});
test('P/E migration automatically rechecks recent legacy cache once across concurrent loads',async t=>{
 const legacy={historyQuality:'latest-revised',sourceUrl:TESTFOLIO_URL,refreshMode:'automatic',retrievedAt:new Date().toISOString(),observations:[{date:quoteDate,value:25}]};
 let calls=0;
 const app=await host(t,async url=>{assert.equal(url,GURUFOCUS_PE_API);calls++;await delay(60);return Response.json(primaryPE());},
   {'51':legacy,[CDS_ID]:{retrievedAt:new Date().toISOString()}},true,['51']);
 const results=await Promise.all([app.call('bootstrap'),app.call('bootstrap')]);
 for(const r of results)assert.equal(r.result.cache['51'].refreshMode,'automatic');
 assert.equal(calls,1);
 await app.refresh('51');
 const again=await app.call('bootstrap');
 assert.equal(again.result.cache['51'].refreshMode,'manual');
 assert.equal(calls,2);
});
test('P/E bootstrap tolerates provider denial and does not stamp or repeatedly retry old data',async t=>{
 const old={historyQuality:'latest-revised',retrievedAt:'2024-01-02T00:00:00Z',observations:[{date:'2024-01-01',value:22}]};
 let calls=0;
 const app=await host(t,async url=>{assert.equal(url,GURUFOCUS_PE_API);calls++;return new Response(secret,{status:403});},
  {'51':old,[CDS_ID]:{retrievedAt:new Date().toISOString()}},true,['51']);
 for(let i=0;i<2;i++)assert.deepEqual((await app.call('bootstrap')).result.cache['51'],old);
 assert.equal(calls,1);assert.deepEqual(app.writes,[]);
});
test('Missing GuruFocus token suspends scheduled P/E; a manual attempt reports setup without scraping',async t=>{
 const old={historyQuality:'latest-revised',sourceUrl:TESTFOLIO_URL,retrievedAt:'2024-01-02T00:00:00Z',observations:[{date:'2024-01-01',value:22}]};
 let calls=0;
 const app=await host(t,async()=>{calls++;throw Error('Unexpected provider request');},
  {'51':old,[CDS_ID]:{retrievedAt:new Date().toISOString()},market:{historyQuality:'import-revised'},recession:{historyQuality:'import-revised'}},true,['51'],'');
 const boot=await app.call('bootstrap');
 assert.equal(boot.result.hasGuruFocusKey,false);assert.deepEqual(boot.result.cache['51'],old);
 await delay(30);const r=await app.refresh('51');
 assert.equal(r.ok,false);assert.match(r.error,/GURUFOCUS_API_KEY/);assert.equal(calls,0);assert.deepEqual(app.writes,[]);
 const record=(await app.diagnostics()).result.kpis.find(k=>k.id==='51');
 assert.match(record.source,/Testfolio/);assert.equal(record.sourceUrl,TESTFOLIO_URL);
});
test('Accept the documented uppercase Data shape and reject ambiguous envelopes',async()=>{
 const {data,...other}=primaryPE();
 const good=await getPE({fetcher:async()=>Response.json({...other,Data:data})});
 assert.equal(good.observations.at(-1).value,24.691);
 await assert.rejects(getPE({fetcher:async()=>Response.json({...other,data,Data:data})}),/unexpected/);
});

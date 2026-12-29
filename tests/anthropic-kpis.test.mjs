import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createFmpKpis,FMP_SYMBOLS,ANT_IPO_DATE} from '../core/fmp-kpis.mjs';
const secret='fixture-not-a-real-secret', now=()=>Date.parse('2026-12-07T19:15:00Z');
const profile={symbol:'ANT',cik:'0002130357',companyName:'Anthropic, PBC',currency:'USD',exchange:'NASDAQ'};
const def=(metric,symbol='ANT')=>({id:`fmp-${symbol.toLowerCase()}-${metric}`,symbol,fmpMetric:metric,unit:'%',frequency:'daily',url:'https://site.financialmodelingprep.com/developer/docs'});
const price=(date,value=100,symbol='ANT')=>({symbol,date,price:value});
const annual=(year,fields={})=>({symbol:'ANT',date:`${year}-12-31`,period:'FY',reportedCurrency:'USD',...fields});
const day=(date,n)=>new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
const sessions=(start,n,symbol='ANT',vary=false)=>{const rows=[];for(let i=0;rows.length<n;i++){const date=day(start,i);if([0,6].includes(new Date(date).getUTCDay()))continue;rows.push(price(date,vary?100+rows.length:100,symbol));}return rows;};
function client(handler,{clock=now}={}){
 const calls=[];
 const c=createFmpKpis({apiKey:secret,now:clock,fetcher:async(address,options)=>{
  const u=new URL(address);assert.equal(u.origin,'https://financialmodelingprep.com');assert.equal(options.headers.apikey,secret);assert.ok(!address.includes(secret));assert.equal(options.redirect,'error');
  calls.push(u);return handler(u,options);
 }});return {c,calls};
}
const normal=(u,rows)=>u.pathname.endsWith('/profile')?Response.json([profile]):Response.json(rows);

test('ANT identity is required and cached; no price before listing or same-day partial quote',async()=>{
 const {c,calls}=client(u=>normal(u,[price('2026-11-18',83),price('2026-11-19',97),price('2026-11-20',88),price('2026-11-20',88),price('2026-12-04',126),price('2026-12-07',110),price('2026-12-08',130),price('2026-11-23',0),price('2026-11-24',-10),price('2026-11-25',50,'OTHER'),price('2026-11-31',42),price('2026-11-27',null)]));
 assert.deepEqual(await c.verifyAntIdentity(),{symbol:'ANT',cik:'2130357',exchange:'NASDAQ',currency:'USD'});
 const s=await c.fetchMetric(def('closePrice'));
 assert.deepEqual(s.observations.map(x=>[x.date,x.value]),[['2026-11-19',97],['2026-11-20',88],['2026-12-04',126]]);
 assert.equal(s.coverageStatus,'available');assert.equal(s.observations[0].availableDate,null);
 assert.equal(calls.length,2);assert.equal(calls[1].searchParams.get('from'),ANT_IPO_DATE);assert.equal(calls[1].searchParams.get('to'),'2026-12-06');
 for(const metric of ['volatility','ma200','drawdown']){const r=await c.fetchMetric(def(metric));assert.equal(r.coverageStatus,'insufficient');assert.deepEqual(r.observations,[]);}
 assert.equal(calls.length,2);
});
test('wrong or absent profile fails closed without requesting prices',async()=>{
 for(const rows of [[],[{...profile,cik:'123456'}],[{...profile,currency:'EUR'}],[{...profile,exchange:'NYSE'}],[{...profile,symbol:'XYZ'}],[profile,profile]]){
  const {c,calls}=client(()=>Response.json(rows));await assert.rejects(c.fetchMetric(def('closePrice')),/identity not verified/);assert.equal(calls.length,1);
 }
});
test('ANT rolling windows start only after 21, 200, and 252 real input sessions',async()=>{
 const all=sessions(ANT_IPO_DATE,260);const clock=()=>Date.parse(day(all.at(-1).date,2));
 const {c}=client(u=>normal(u,all),{clock});
 for(const [metric,count,offset] of [['volatility',240,20],['ma200',61,199],['drawdown',9,251]]){
  const s=await c.fetchMetric(def(metric));assert.equal(s.observations.length,count);assert.equal(s.observations[0].date,all[offset].date);assert.ok(s.observations.every(x=>x.value===0));
 }
});
test('pre-IPO fiscal history is revised only; loss denominators never manufacture a ratio',async()=>{
 const income=[annual(2023,{revenue:10,netIncome:-40}),annual(2024,{revenue:20,netIncome:-50}),annual(2025,{revenue:40,netIncome:-60}),{...annual(2025,{revenue:99,netIncome:1}),period:'Q4',date:'2025-09-30'}];
 const cash=[annual(2023,{freeCashFlow:-5,operatingCashFlow:-3}),annual(2024,{freeCashFlow:-4,operatingCashFlow:-2}),annual(2025,{freeCashFlow:-2,operatingCashFlow:-1})];
 const {c,calls}=client(u=>normal(u,u.pathname.includes('cash-flow')?cash:income));
 await assert.rejects(c.fetchMetric(def('netMargin'),{mode:'firstRelease'}),/first-release/);assert.equal(calls.length,0);
 const rev=await c.fetchMetric(def('revenueGrowth'));assert.deepEqual(rev.observations.map(x=>x.value),[100,100]);assert.equal(rev.historyQuality,'latest-revised');
 assert.deepEqual((await c.fetchMetric(def('netMargin'))).observations.map(x=>x.value),[-400,-250,-150]);
 assert.deepEqual((await c.fetchMetric(def('fcfMargin'))).observations.map(x=>x.value),[-50,-20,-5]);
 for(const m of ['incomeGrowth','cashConversion'])assert.equal((await c.fetchMetric(def(m))).coverageStatus,'insufficient');
 assert.ok(calls.filter(u=>!u.pathname.endsWith('/profile')).every(u=>u.searchParams.get('period')==='annual'&&u.searchParams.get('limit')==='5'));
});
test('no annual market valuation before listing, even if provider supplies a positive multiple',async()=>{
 const {c}=client(u=>normal(u,u.pathname.endsWith('/ratios')?[annual(2025,{priceToFreeCashFlowRatio:12})]:u.pathname.includes('cash-flow')?[annual(2025,{freeCashFlow:10})]:[annual(2025,{revenue:20,netIncome:2})]));
 await assert.rejects(c.fetchMetric(def('priceFcf')),/No valid dated rows/);
 const clock=()=>Date.parse('2027-03-15');const {c:later}=client(u=>normal(u,u.pathname.endsWith('/ratios')?[annual(2025,{priceToFreeCashFlowRatio:12}),annual(2026,{priceToFreeCashFlowRatio:30})]:u.pathname.includes('cash-flow')?[annual(2025,{freeCashFlow:10}),annual(2026,{freeCashFlow:20})]:[annual(2025,{revenue:20,netIncome:2}),annual(2026,{revenue:50,netIncome:3})]),{clock});
 assert.deepEqual((await later.fetchMetric(def('priceFcf'))).observations.map(x=>[x.date,x.value]),[['2026-12-31',30]]);
});
test('ANT EPS revisions need separate same-target positive snapshots; no pre-listing baseline',async()=>{
 let clock=now(),eps=2;const {c}=client(u=>normal(u,[{symbol:'ANT',date:'2027-12-31',epsAvg:eps}]),{clock:()=>clock});
 const first=await c.fetchMetric(def('epsRevision'),{previousSeries:{fmpSnapshots:[{date:'2026-11-18',estimates:[{period:'2027-12-31',eps:1}]}]}});
 assert.equal(first.coverageStatus,'collecting');assert.equal(first.fmpSnapshots.length,1);
 const same=await c.fetchMetric(def('epsRevision'),{previousSeries:first});assert.equal(same.fmpSnapshots.length,1);assert.equal(same.observations.length,0);
 clock+=86400000;eps=3;const next=await c.fetchMetric(def('epsRevision'),{previousSeries:first});assert.equal(next.observations[0].value,50);assert.equal(next.observations[0].targetPeriod,'2027-12-31');
 clock+=86400000;eps=-3;const loss=await c.fetchMetric(def('epsRevision'),{previousSeries:next});assert.equal(loss.observations.length,1);
});
test('ANT errors are safe; FMP plan restriction, empty data, missing secret and throttling are not zeros',async()=>{
 const missing=createFmpKpis({apiKey:'',fetcher:()=>assert.fail('network on absent secret')});await assert.rejects(missing.fetchMetric(def('closePrice')),/not configured/);
 for(const [response,match] of [[()=>new Response(secret,{status:403}),/restricted/],[()=>Response.json([]),/No valid/],[()=>Response.json({message:secret}),/entitled dataset/]]){
  const {c}=client(u=>u.pathname.endsWith('/profile')?Response.json([profile]):response());
  await assert.rejects(c.fetchMetric(def('closePrice')),e=>match.test(e.message)&&!e.message.includes(secret));
 }
 const {c,calls}=client(()=>new Response(secret,{status:429}));await assert.rejects(c.fetchMetric(def('closePrice')),/rate/);await assert.rejects(c.fetchMetric(def('netMargin','AAPL')),/pause/);assert.equal(calls.length,1);
});
test('basket calls exactly six original symbols, does not call ANT, and cannot shrink denominator',async()=>{
 const six=['AAPL','NVDA','GOOG','BRK.A','ASML','TSM'];assert.deepEqual(FMP_SYMBOLS,six);
 const wire=['AAPL','NVDA','GOOG','BRK-A','ASML','TSM'];
 const clock=()=>Date.parse('2026-12-07');const get=u=>{const symbol=u.searchParams.get('symbol');assert.ok(wire.includes(symbol));return Response.json(sessions('2025-01-02',symbol==='TSM'?200:201,symbol,symbol==='AAPL'));};
 const {c,calls}=client(get,{clock});const s=await c.fetchMetric(def('basketBreadth','BASKET'));assert.equal(s.observations.length,1);assert.equal(s.observations[0].value,100/6);assert.deepEqual(calls.map(u=>u.searchParams.get('symbol')),wire);
 const {c:missing}=client(u=>u.searchParams.get('symbol')==='TSM'?new Response('',{status:403}):get(u),{clock});await assert.rejects(missing.fetchMetric(def('basketBreadth','BASKET')),/restricted/);
});
test('catalogue has 18 opt-in ANT candidates, unique IDs and positive ranks, reserve rank 172 for CDS',async()=>{
 const catalogue=JSON.parse(await readFile(new URL('../data/catalogue.json',import.meta.url)));
 const groups=JSON.parse(await readFile(new URL('../data/catalogue-groups.json',import.meta.url)));
 const ant=catalogue.filter(k=>k.symbol==='ANT');assert.equal(ant.length,18);assert.equal(new Set(catalogue.map(k=>k.id)).size,catalogue.length);
 const positive=catalogue.filter(k=>k.rank>0);assert.equal(new Set(positive.map(k=>k.rank)).size,positive.length);
 assert.deepEqual(ant.map(k=>k.rank),Array.from({length:18},(_,i)=>173+i));assert.ok(ant.every(k=>!k.default&&k.adapter==='fmp'&&k.series.length===1&&k.series[0]==='ANT'&&k.historyNote));
 const basket=catalogue.find(k=>k.id==='fmp-basket-breadth');assert.equal(basket.rank,171);assert.deepEqual(basket.series,FMP_SYMBOLS);
 const cds=catalogue.find(k=>k.rank===172);if(cds)assert.equal(cds.id,'tr-cds-5y-usd');
 assert.deepEqual(groups.find(g=>g.id==='fmp-ant').ids,ant.map(k=>k.id));for(const k of ant)assert.equal(groups.filter(g=>g.ids.includes(k.id)).length,1);
});

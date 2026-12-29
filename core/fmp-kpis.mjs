import {EXTRA_METRICS,fetchFmpExtra} from './fmp-extra.mjs';
import {validDate} from './series.mjs';
export const FMP_SYMBOLS=['AAPL','NVDA','GOOG','BRK.A','ASML','TSM'];
// Keep FMP_SYMBOLS fixed: it is the breadth basket, not the company allowlist.
export const ANT_IPO_DATE='2026-11-19';
export const ANT_CIK='2130357';
const antProfile=r=>r&&r.symbol==='ANT'&&String(r.cik??'').replace(/^0+/,'')===ANT_CIK&&r.currency==='USD'&&/NASDAQ/i.test(String(r.exchangeShortName||r.exchange||''));
const numeric=x=>typeof x==='number'&&Number.isFinite(x);
const paths={profile:'profile',prices:'historical-price-eod/light',income:'income-statement',cash:'cash-flow-statement',estimates:'analyst-estimates',balance:'balance-sheet-statement',ratios:'ratios'};
const fields={prices:['price'],income:['revenue','netIncome','operatingIncome','grossProfit','ebit','ebitda'],cash:['operatingCashFlow','freeCashFlow'],estimates:['epsAvg'],balance:['netDebt','inventory','netReceivables'],ratios:['priceToFreeCashFlowRatio']};
export function createFmpKpis({apiKey='',fetcher=fetch,now=Date.now}={}){
 const cache=new Map();let blockedUntil=0;
 async function dataset(symbol,kind){
  const key=symbol+':'+kind,old=cache.get(key);
  if(old&&now()<old.until)return old.promise;
  const promise=(async()=>{
   if(!apiKey.trim())throw Error('FMP_API_KEY is not configured on this server.');
   if(now()<blockedUntil)throw Error('FMP authentication or rate limit pause; retry tomorrow.');
   // FMP uses a hyphen for Berkshire Class A. Keep the original catalogue and cache IDs.
   const providerSymbol=symbol==='BRK.A'?'BRK-A':symbol;
   const url=new URL('https://financialmodelingprep.com/stable/'+paths[kind]);url.searchParams.set('symbol',providerSymbol);
   if(kind==='prices'){const start=new Date(now());start.setUTCFullYear(start.getUTCFullYear()-5);const from=start.toISOString().slice(0,10);const end=new Date(now()-(symbol==='ANT'?86400000:0)).toISOString().slice(0,10);url.searchParams.set('from',symbol==='ANT'&&from<ANT_IPO_DATE?ANT_IPO_DATE:from);url.searchParams.set('to',end);}
   else if(kind!=='profile'){url.searchParams.set('period','annual');url.searchParams.set('limit','5');}
   const request=async()=>{
     try{return await fetcher(url.toString(),{headers:{apikey:apiKey.trim(),Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(12000)});}
     catch{throw Error('FMP network request failed.');}
   };
   let response=await request(),full=false;
   // Both routes use the same account, exact listing and historical window.
   // Use only the close field from Full, never a dividend-adjusted substitute.
   if(kind==='prices'&&FMP_SYMBOLS.includes(symbol)&&[402,403].includes(response.status)&&now()>=blockedUntil){
     await response.body?.cancel();
     url.pathname='/stable/historical-price-eod/full';
     full=true;
     response=await request();
   }
   if([401,429].includes(response.status))blockedUntil=now()+86400000;
   if(!response.ok){
     await response.body?.cancel();
     throw Error([402,403].includes(response.status)?'FMP access restricted for '+symbol+' ('+(full?'Light and Full EOD':kind)+').':response.status===429?'FMP request rate or allowance reached.':response.status===401?'FMP rejected the API key.':'FMP provider request failed.');
   }
   let text='',bytes=0;const reader=response.body.getReader(),decoder=new TextDecoder();
   while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.length;if(bytes>4000000){await reader.cancel();throw Error('FMP response too large.');}text+=decoder.decode(value,{stream:true});}text+=decoder.decode();
   let payload;try{payload=JSON.parse(text);}catch{throw Error('FMP returned invalid JSON.');}
   if(!Array.isArray(payload))throw Error('FMP did not return an entitled dataset.');
   if(full)payload=payload.map(r=>({symbol:r?.symbol,date:r?.date,price:r?.close}));
   if(kind==='profile'){
    if(payload.length!==1||!antProfile(payload[0]))throw Error('FMP ANT identity not verified: expected Anthropic CIK 2130357, Nasdaq, USD.');
    return {rows:payload,rejected:0,checkedAt:new Date(now()).toISOString()};
   }
   const today=new Date(now()).toISOString().slice(0,10),seen=new Set();
   const rows=payload.filter(r=>r&&r.symbol===providerSymbol&&validDate(r.date)&&(kind==='estimates'||r.date<=today)&&(symbol!=='ANT'||kind!=='prices'||(r.date>=ANT_IPO_DATE&&r.date<today&&numeric(r.price)&&r.price>0))&&(symbol!=='ANT'||kind!=='ratios'||r.date>=ANT_IPO_DATE)&&fields[kind].some(f=>numeric(r[f]))&&(kind==='prices'||kind==='estimates'||r.period==='FY')).sort((a,b)=>a.date.localeCompare(b.date)).filter(r=>{if(seen.has(r.date))return false;seen.add(r.date);return true;});
   if(!rows.length)throw Error('No valid dated rows for the requested symbol and annual period.');
   return {rows,rejected:payload.length-rows.length,checkedAt:new Date(now()).toISOString(),full};
  })().catch(e=>{
    // Keep single-flight and short negative caching without pinning failures for a day.
    const entry=cache.get(key);
    if(entry?.promise===promise)entry.until=now()+300_000;
    throw Error(e.message?.startsWith('FMP')||e.message?.startsWith('No valid')?e.message:'FMP network request failed.');
  });
  cache.set(key,{until:now()+86400000,promise});return promise;
 }
 async function fetchMetric(def,{previousSeries,mode='latest'}={}){
  if(def.fmpMetric!=='basketBreadth'&&!FMP_SYMBOLS.includes(def.symbol)&&def.symbol!=='ANT')throw Error('Unsupported FMP symbol.');
  if(mode==='firstRelease')throw Error('FMP KPIs require current/revised history mode; first-release history is not verified.');
  if(def.symbol==='ANT'&&def.fmpMetric!=='basketBreadth'){
   if(new Date(now()).toISOString().slice(0,10)<ANT_IPO_DATE)throw Error('FMP ANT is not listed on this as-of date.');
   await dataset('ANT','profile');
  }
  if(EXTRA_METRICS.includes(def.fmpMetric)){
   const result=await fetchFmpExtra(def,dataset,FMP_SYMBOLS,now);
   if(def.symbol==='ANT'&&def.fmpMetric!=='basketBreadth'){const warning=' ANT fiscal history is latest-revised, not verified as-of disclosures. Annual price/FCF excludes pre-listing fiscal periods.';result.providerWarning+=warning;result.coverageNote+=warning;}
   return result;
  }
  const metric=def.fmpMetric,prices=['ma200','drawdown','volatility','closePrice'].includes(metric),revision=metric==='epsRevision';
  const input=await dataset(def.symbol,prices?'prices':revision?'estimates':'income');
  const rows=input.rows;let observations=[],missing=input.rejected,snapshots=previousSeries?.fmpSnapshots||[],note='';
  const add=(date,value,extra={})=>{if(numeric(value))observations.push({date,value,availableDate:null,...extra});else missing++;};
  if(prices){
   const clean=rows.filter(r=>numeric(r.price)&&r.price>0);missing+=rows.length-clean.length;
   for(let i=0;i<clean.length;i++){
    if(metric==='closePrice')add(clean[i].date,clean[i].price);
    if(metric==='ma200'&&i>=199)add(clean[i].date,100*(clean[i].price/(clean.slice(i-199,i+1).reduce((a,r)=>a+r.price,0)/200)-1));
    if(metric==='drawdown'&&i>=251)add(clean[i].date,100*(clean[i].price/Math.max(...clean.slice(i-251,i+1).map(r=>r.price))-1));
    if(metric==='volatility'&&i>=20){const returns=clean.slice(i-19,i+1).map((r,j)=>Math.log(r.price/clean[i-20+j].price)),mean=returns.reduce((a,b)=>a+b,0)/20;add(clean[i].date,100*Math.sqrt(252*returns.reduce((a,r)=>a+(r-mean)**2,0)/19));}
   }
   note=(input.full?'FMP Full EOD close. ':'Daily FMP Light price. ')+'Adjustment status unverified, not total return. Corporate actions may distort price-derived metrics. Windows use available sessions; warm-up omitted.';
  }else if(revision){
   const date=input.checkedAt.slice(0,10),estimates=rows.filter(r=>r.date>date&&numeric(r.epsAvg)).map(r=>({period:r.date,eps:r.epsAvg}));
   if(!estimates.length)throw Error('No valid future annual epsAvg estimates.');
   if(def.symbol==='ANT')snapshots=snapshots.filter(s=>validDate(s.date)&&s.date>=ANT_IPO_DATE&&s.date<=date);
   if(!snapshots.some(s=>s.date===date))snapshots=[...snapshots,{date,estimates}];
   snapshots=snapshots.slice(-7500);
   for(let i=1;i<snapshots.length;i++){
    const current=snapshots[i],prior=snapshots[i-1];const target=current.estimates.find(e=>e.period>current.date&&prior.estimates.some(p=>p.period===e.period));
    if(!target)continue;const base=prior.estimates.find(e=>e.period===target.period);
    if(base.eps>0&&target.eps>0)add(current.date,100*(target.eps/base.eps-1),{availableDate:current.date,targetPeriod:target.period});else missing++;
   }
   note='Change since the preceding saved daily snapshot, matching the same nearest future fiscal year. Positive EPS only; no historical revision backfill. '+snapshots.length+' snapshot(s) saved.';
  }else{
   let cash=null;
   if(['fcfMargin','cashConversion'].includes(metric)){const c=await dataset(def.symbol,'cash');cash=new Map(c.rows.map(r=>[r.date,r]));missing+=c.rejected;}
   for(let i=0;i<rows.length;i++){
    const r=rows[i],prev=rows[i-1];let value=NaN;
    if(metric==='revenueGrowth'||metric==='incomeGrowth'){
     const f=metric==='revenueGrowth'?'revenue':'netIncome';const days=prev?(Date.parse(r.date)-Date.parse(prev.date))/86400000:0;
     if(prev&&days>=330&&days<=400&&r.reportedCurrency&&r.reportedCurrency===prev.reportedCurrency&&numeric(r[f])&&numeric(prev[f])&&prev[f]>0&&(metric!=='incomeGrowth'||r[f]>=0))value=100*(r[f]/prev[f]-1);
    }
    if(metric==='netMargin'&&numeric(r.netIncome)&&numeric(r.revenue)&&r.revenue>0)value=100*r.netIncome/r.revenue;
    const c=cash?.get(r.date),matching=c&&r.reportedCurrency&&r.reportedCurrency===c.reportedCurrency;
    if(metric==='fcfMargin'&&matching&&numeric(c.freeCashFlow)&&numeric(r.revenue)&&r.revenue>0)value=100*c.freeCashFlow/r.revenue;
    if(metric==='cashConversion'&&matching&&numeric(c.operatingCashFlow)&&numeric(r.netIncome)&&r.netIncome>0)value=c.operatingCashFlow/r.netIncome;
    add(r.date,value);
   }
   note='Annual fiscal periods, latest revised statements. Up to 5 annual rows requested (Starter); entitlement may shorten coverage. Matched dates/currencies for cross-statement ratios. Invalid or missing fields, nonpositive growth bases and loss transitions are omitted.';
  }
  const cutoff=new Date(now());cutoff.setUTCFullYear(cutoff.getUTCFullYear()-20);observations=observations.filter(p=>p.date>=cutoff.toISOString().slice(0,10));
  if(def.symbol==='ANT')note+=' ANT began trading 2026-11-19. No pre-listing prices; current UTC day excluded. Fiscal statements are revised historical data, not verified point-in-time disclosures.';
  const status=observations.length?'available':revision?'collecting':'insufficient';
  return {id:def.id,observations,historyQuality:revision?'fmp-snapshots':'latest-revised',source:'Financial Modeling Prep · '+def.symbol,sourceUrl:def.url,unit:def.unit,frequency:def.frequency,retrievedAt:input.checkedAt,missing,fmpSnapshots:revision?snapshots:undefined,coverageStatus:status,providerWarning:note,coverageNote:`${status}: ${observations.length} calculated observations${observations.length?' · '+observations[0].date+' to '+observations.at(-1).date:''}. Input: ${rows.length} rows · ${rows[0].date} to ${rows.at(-1).date}. ${missing} invalid/unusable row(s). ${note}`};
 }
 async function verifyAntIdentity(){await dataset('ANT','profile');return {symbol:'ANT',cik:ANT_CIK,exchange:'NASDAQ',currency:'USD'};}
 return {fetchMetric,verifyAntIdentity};
}

import {validDate,today,latestObservation} from './series.mjs';
export const PE_URL='https://www.multpl.com/s-p-500-pe-ratio/table/by-month';
export const PE_YEAR_URL='https://www.multpl.com/s-p-500-pe-ratio/table/by-year';
export const PCF_URL='https://www.ssga.com/us/en/individual/etfs/state-street-spdr-sp-500-etf-trust-spy';
const plain=s=>s.replace(/&#x([0-9a-f]+);/gi,(_,n)=>String.fromCodePoint(parseInt(n,16))).replace(/&#(\d+);/g,(_,n)=>String.fromCodePoint(Number(n))).replace(/<[^>]*>/g,' ').replace(/&(?:nbsp|ensp|emsp);|&#160;/g,' ').replace(/\s+/g,' ').trim();
function sourceDate(s){
 const m=plain(s).match(/^(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2}),? (\d{4})$/);
 if(!m)throw Error('Valuation source date is missing or invalid.');
 const date=`${m[3]}-${String(['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].indexOf(m[1])+1).padStart(2,'0')}-${m[2].padStart(2,'0')}`;
 if(!validDate(date)||date>today())throw Error('Valuation source date is invalid or in the future.');return date;
}
function ratio(s){const v=plain(s).replace(/†/g,'').trim();if(!/^\d+(?:\.\d+)?$/.test(v)||!Number.isFinite(Number(v))||Number(v)<=0)throw Error('Valuation ratio is missing or invalid.');return Number(v);}
export function parsePE(html){
 const table=html.match(/<table\b[^>]*\bid=["']datatable["'][^>]*>([\s\S]*?)<\/table>/i)?.[1];
 if(!table||!html.includes('S&P 500 PE Ratio')&&!html.includes('S&amp;P 500 PE Ratio'))throw Error('P/E source format changed. Cached data is preserved.');
 const points=[];
 for(const row of table.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
  const cells=[...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(x=>x[1]);if(!cells.length)continue;
  if(cells.length!==2)throw Error('P/E source row format changed.');
  // Explicit historical gaps are allowed; never turn them into zeroes.
  if(/^(?:N\/A|NA|—|-)$/.test(plain(cells[1])))continue;
  points.push({date:sourceDate(cells[0]),value:ratio(plain(cells[1]).replace(/^†?\s*\(Estimate\)\s*/i,''))});
 }
 if(points.length<12||new Set(points.map(p=>p.date)).size!==points.length)throw Error('P/E history is incomplete or duplicated.');
 const from=new Date();from.setUTCFullYear(from.getUTCFullYear()-20);
 return points.filter(p=>p.date>=from.toISOString().slice(0,10)).sort((a,b)=>a.date.localeCompare(b.date));
}
export function parsePCF(html){
 const sections=[...html.matchAll(/<section\b[^>]*>([\s\S]*?)<\/section>/gi)].map(m=>m[1]).filter(s=>/<h2\b[^>]*>\s*Index Characteristics\b/.test(s));
 if(sections.length!==1)throw Error('Index characteristics are missing or ambiguous. Cached data is preserved.');
 const s=sections[0],stamp=s.match(/<span\b[^>]*class=["']date["'][^>]*>\s*as of ([\s\S]*?)<\/span>/i)?.[1];
 const rows=[...s.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map(m=>m[1]).filter(r=>plain(r.match(/<th\b[^>]*>([\s\S]*?)<\/th>/i)?.[1]||'')==='Price/Cash Flow');
 if(!stamp||rows.length!==1)throw Error('Index cash-flow ratio or its date is missing.');
 return [{date:sourceDate(stamp),value:ratio(rows[0].match(/<td\b[^>]*>([\s\S]*?)<\/td>/i)?.[1]||'')}];
}
async function requestTable(url,fetcher,signal){
 const timeout=AbortSignal.timeout(url===PCF_URL?30000:8000);
 let response;
 try{
  response=await fetcher(url,{signal:signal?AbortSignal.any([signal,timeout]):timeout,
   headers:{'User-Agent':'MacroSignals/0.1 (personal economic research)'}});
 }catch{throw Error('Valuation source unreachable. Cached data retained.');}
 if(!response.ok){
  const failure=Error('Valuation source returned HTTP '+response.status+'. Cached data retained.');
  failure.stop=response.status>=400&&response.status<500&&![404,408,410].includes(response.status);
  throw failure;
 }
 let html;
 try{html=await response.text();}catch{throw Error('Valuation download interrupted. Cached data retained.');}
 if(html.length>4_000_000)throw Error('Valuation response is too large.');
 return html;
}

export const TESTFOLIO_URL='https://testfol.io/charts/s-p-500-pe-ratio/table/by-month';
const multplSource='Multpl / S&P reported earnings';
const months='January February March April May June July August September October November December'.split(' ');

export function parseTestfolio(html){
 const visible=html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
 const heading=plain(visible.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1]||'').replace(/&amp;|&#38;/g,'&');
 if(heading!=='S&P 500 PE Ratio by Month')throw Error('Unexpected Testfolio indicator.');
 const text=plain(visible).replace(/&middot;/g,'·');
 const quotes=[...text.matchAll(/Latest estimate\s*·\s*([A-Z][a-z]{2} \d{1,2}, \d{4})\s+(\d+(?:\.\d+)?)(?=\s|$)/g)];
 if(quotes.length!==1)throw Error('Missing or ambiguous Testfolio closing estimate.');
 const latest={date:sourceDate(quotes[0][1]),value:ratio(quotes[0][2]),sourceUrl:TESTFOLIO_URL,estimate:true,approximate:true};
 if([0,6].includes(new Date(latest.date).getUTCDay()))throw Error('Invalid closing session.');
 const cutoff=new Date();cutoff.setUTCFullYear(cutoff.getUTCFullYear()-20);
 const start=cutoff.toISOString().slice(0,10),rows=new Map();
 for(const [,row] of visible.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)){
  const cells=[...row.matchAll(/<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(m=>m[1]);
  if(cells.length!==2)continue;
  const date=cells[0].match(/<time\b[^>]*\bdatetime=["'](\d{4}-\d{2}-01)["']/i)?.[1];
  if(!date||date<start)continue;
  if(!validDate(date)||date>=latest.date||rows.has(date)||plain(cells[0])!==months[Number(date.slice(5,7))-1]+' '+date.slice(0,4))
   throw Error('Inconsistent Testfolio monthly dates.');
  rows.set(date,{date,value:ratio(cells[1]),sourceUrl:TESTFOLIO_URL});
 }
 if(rows.size<12)throw Error('Missing Testfolio monthly history.');
 return {latest,monthly:[...rows.values()]};
}

// Fill missing months without rewriting cached history. Only the current
// month's provisional close rolls forward. Retain the original provider dates.
function mergePE(prior,monthly,latest){
 const byDate=new Map(),covered=new Set();
 for(const point of prior){
  if(point.estimate&&point.date.slice(0,7)===latest.date.slice(0,7))continue;
  byDate.set(point.date,point);covered.add(point.date.slice(0,7));
 }
 for(const point of monthly)if(!covered.has(point.date.slice(0,7)))byDate.set(point.date,point);
 byDate.set(latest.date,latest);
 return [...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date));
}

async function loadPE(fetcher,signal,previousSeries){
 if(signal?.aborted)throw Error('Refresh cancelled.');
 const prior=previousSeries?.historyQuality==='latest-revised'?previousSeries.observations||[]:[];
 const last=latestObservation(prior);
 const current=point=>point&&Date.now()-Date.parse(point.date)<7*86400000&&point.date>=(last?.date||'');
 try{
  const {latest,monthly}=parseTestfolio(await requestTable(TESTFOLIO_URL,fetcher,signal));
  if(!current(latest))throw Error('Testfolio returned older P/E data.');
  return {url:TESTFOLIO_URL,observations:mergePE(prior,monthly,latest),
   providerWarning:'Closing estimate based on trailing reported earnings. Monthly observations use average index prices.'};
 }catch(primary){
  if(signal?.aborted)throw Error('Refresh cancelled.');
  try{
   const result=await loadMultpl(fetcher,signal,current);
   const latest=result.observations.at(-1);
   const rows=result.url===PE_URL?result.observations.slice(0,-1):[];
   return {...result,observations:mergePE(prior,rows,latest),
    providerWarning:'Testfolio unavailable. '+(result.providerWarning||'Using Multpl trailing P/E.')};
  }catch(backup){
   if(signal?.aborted)throw Error('Refresh cancelled.');
   throw Error('Testfolio: '+primary.message+' Multpl: '+backup.message+' Cached P/E retained.');
  }
 }
}

async function loadMultpl(fetcher,signal,current){
 // The annual table carries the same trailing P/E estimate. Its annual
 // history must never replace monthly data or populate missing months.
 for(const url of [PE_URL,PE_URL,PE_YEAR_URL]){
  if(signal?.aborted)throw Error('Refresh cancelled.');
  try{
   const html=await requestTable(url,fetcher,signal);
   const rows=parsePE(html);
   const latest=rows.at(-1);
   if(!current(latest))
    throw Error('Multpl returned older P/E data. Cached readings retained.');
   if(url===PE_URL)return {url,observations:rows};
   // Do not mislabel an ordinary January annual data point as a current estimate.
   const firstRow=html.match(/<table\b[^>]*\bid=["']datatable["'][^>]*>[\s\S]*?<td\b[^>]*>([\s\S]*?)<\/td>\s*<td\b[^>]*>([\s\S]*?)<\/td>/i);
   if(!firstRow||sourceDate(firstRow[1])!==latest.date||!/(?:†|\(Estimate\))/.test(plain(firstRow[2])))
    throw Error('Multpl has no dated trailing P/E estimate. Cached readings retained.');
   return {url,observations:[latest],
    providerWarning:'Multpl monthly table unavailable. Only the latest dated P/E was read from its annual table.'};
  }catch(error){
   if(signal?.aborted)throw Error('Refresh cancelled.');
   if(error.stop||url===PE_YEAR_URL)throw error;
  }
 }
}

export async function fetchValuation(def,{fetcher=fetch,signal,previousSeries}={}){
 if(previousSeries&&['user-first-release','import-revised'].includes(previousSeries.historyQuality))throw Error('Imported valuation history is preserved. Remove it before enabling provider refresh.');
 let {url,observations,providerWarning}=def.adapter==='sp500-pe'?await loadPE(fetcher,signal,previousSeries):
  {url:PCF_URL,observations:parsePCF(await requestTable(PCF_URL,fetcher,signal))};
 const last=observations.at(-1);if(!last||Date.now()-Date.parse(last.date)>45*86400000)throw Error('Valuation source has not published recent data. Cached data is preserved.');
 if(def.adapter==='ssga'&&previousSeries?.sourceUrl===url&&previousSeries.historyQuality==='latest-revised'){
  const byDate=new Map(previousSeries.observations.map(p=>[p.date,p]));for(const p of observations)byDate.set(p.date,p);
  observations=[...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date));
 }
 const latestSource=def.adapter==='sp500-pe'&&url!==TESTFOLIO_URL?multplSource:def.source;
 const mixed=def.adapter==='sp500-pe'&&observations.some(p=>p.sourceUrl===TESTFOLIO_URL)&&observations.some(p=>p.sourceUrl!==TESTFOLIO_URL);
 return {id:def.id,observations,historyQuality:'latest-revised',sourceUrl:url,latestSource,source:mixed?'Testfolio and Multpl':latestSource,providerWarning,unit:def.unit,frequency:def.frequency,retrievedAt:new Date().toISOString(),missing:0,components:[],transform:'level'};
}

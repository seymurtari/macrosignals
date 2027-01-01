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

// These legacy URLs identify preserved cache rows; never fetch their HTML.
export const TESTFOLIO_URL='https://testfol.io/charts/s-p-500-pe-ratio/table/by-month';
export const GURUFOCUS_PE_URL='https://www.gurufocus.com/economic_indicators/57/sp-500-pe-ratio';
export const GURUFOCUS_PE_API='https://api.gurufocus.com/data/economic/57';
export const GURUFOCUS_PE_SOURCE='GuruFocus · trailing P/E';
const legacySource='Legacy P/E history / GuruFocus daily';

export function parseGuruFocusPE(payload,now=new Date()){
 const end=now.toISOString().slice(0,10),cutoff=new Date(now);
 cutoff.setUTCFullYear(cutoff.getUTCFullYear()-20);
 const start=cutoff.toISOString().slice(0,10);
 // Live endpoint uses lowercase data; documentation shows uppercase Data.
 // Accept exactly one of the two schemas, with validated identity.
 const records=payload?.data??payload?.Data;
 // A forward P/E or operating earnings response must never be substituted.
 if(!payload||![57,'57'].includes(payload.id)||payload.indicator!=='S&P 500 PE Ratio'||(payload.data!=null&&payload.Data!=null)||!Array.isArray(records)||!records.length||records.length>100000)
  throw Error('GuruFocus returned an unexpected trailing P/E series.');
 const rows=new Map();
 for(const p of records){
  if(!p||!validDate(p.date)||p.date>end)throw Error('GuruFocus returned an invalid P/E date.');
  if(p.date<start)continue;
  if(typeof p.value!=='number'||!Number.isFinite(p.value)||p.value<=0)throw Error('GuruFocus returned an invalid P/E value.');
  if(rows.has(p.date))throw Error('GuruFocus returned duplicate P/E dates.');
  rows.set(p.date,{date:p.date,value:p.value,sourceUrl:GURUFOCUS_PE_URL,valuationBasis:'daily-trailing'});
 }
 const observations=[...rows.values()].sort((a,b)=>a.date.localeCompare(b.date));
 if(!observations.length)throw Error('GuruFocus returned no usable recent P/E observations.');
 const latest=observations.at(-1);
 if(now.getTime()-Date.parse(latest.date)>7*86400000||[0,6].includes(new Date(latest.date).getUTCDay()))
  throw Error('GuruFocus returned an old or invalid closing-session P/E.');
 return observations;
}

async function loadGuruFocusPE(fetcher,signal,previousSeries,key){
 if(signal?.aborted)throw Error('Refresh cancelled.');
 if(typeof key!=='string'||!key.trim())throw Error('Configure GURUFOCUS_API_KEY privately in deployment Secrets. Cached P/E retained.');
 if(/[\r\n]/.test(key))throw Error('Invalid GuruFocus API key configuration. Cached P/E retained.');
 const timeout=AbortSignal.timeout(15000);
 let response;
 try{
  response=await fetcher(GURUFOCUS_PE_API,{signal:signal?AbortSignal.any([signal,timeout]):timeout,
   redirect:'error',headers:{Authorization:key.trim(),Accept:'application/json'}});
 }catch{throw Error(signal?.aborted?'Refresh cancelled.':'GuruFocus API unreachable. Cached P/E retained.');}
 if(!response.ok)throw Error('GuruFocus API returned HTTP '+response.status+'. Cached P/E retained.');
 let payload;
 try{
  const body=await response.text();
  if(body.length>4_000_000)throw Error();
  payload=JSON.parse(body);
 }catch{throw Error('GuruFocus returned an unreadable P/E response. Cached P/E retained.');}
 const daily=parseGuruFocusPE(payload);
 const prior=previousSeries?.historyQuality==='latest-revised'?previousSeries.observations||[]:[];
 const last=latestObservation(prior);
 if(last&&daily.at(-1).date<last.date)throw Error('GuruFocus returned older P/E data. Cached P/E retained.');
 // Archive the original series verbatim (including provisional quotes and
 // historical monthly averages). The active chart retains all earlier cached
 // dates and only switches providers at the last legacy date. Same-date
 // overlap belongs to the new feed, while the original remains exportable.
 const legacy=previousSeries?.peLegacyObservations??prior.filter(p=>p.sourceUrl!==GURUFOCUS_PE_URL);
 const legacyEnd=latestObservation(legacy)?.date||'';
 const byDate=new Map(prior.map(p=>[p.date,p]));
 for(const p of daily)if(p.date>=legacyEnd)byDate.set(p.date,p);
 const observations=[...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date));
 return {url:GURUFOCUS_PE_URL,observations,peLegacyObservations:legacy,
  peLegacySource:previousSeries?.peLegacySource??(legacy.length?previousSeries?.source||previousSeries?.latestSource||'Legacy P/E history':null),
  latestSource:GURUFOCUS_PE_SOURCE,source:legacy.length?legacySource:GURUFOCUS_PE_SOURCE,
  providerWarning:'GuruFocus daily trailing P/E, latest-revised; earnings publication vintage is unverified. '+(legacy.length?'Earlier monthly averages and estimates are retained and separately exportable; the source and observation basis change at migration.':'No earlier monthly average series is implied.')};
}

export async function fetchValuation(def,{fetcher=fetch,signal,previousSeries,guruFocusApiKey}={}){
 if(previousSeries&&['user-first-release','import-revised'].includes(previousSeries.historyQuality))throw Error('Imported valuation history is preserved. Remove it before enabling provider refresh.');
 let {url,observations,providerWarning,latestSource,source,peLegacyObservations,peLegacySource}=def.adapter==='sp500-pe'?await loadGuruFocusPE(fetcher,signal,previousSeries,guruFocusApiKey):
  {url:PCF_URL,observations:parsePCF(await requestTable(PCF_URL,fetcher,signal))};
 const last=observations.at(-1);if(!last||Date.now()-Date.parse(last.date)>45*86400000)throw Error('Valuation source has not published recent data. Cached data is preserved.');
 if(def.adapter==='ssga'&&previousSeries?.sourceUrl===url&&previousSeries.historyQuality==='latest-revised'){
  const byDate=new Map(previousSeries.observations.map(p=>[p.date,p]));for(const p of observations)byDate.set(p.date,p);
  observations=[...byDate.values()].sort((a,b)=>a.date.localeCompare(b.date));
 }
 return {id:def.id,observations,historyQuality:'latest-revised',sourceUrl:url,latestSource:latestSource||def.source,source:source||def.source,providerWarning,
  ...(def.adapter==='sp500-pe'?{peLegacyObservations,peLegacySource}:{}),
  unit:def.unit,frequency:def.frequency,retrievedAt:new Date().toISOString(),missing:0,components:[],transform:'level'};
}

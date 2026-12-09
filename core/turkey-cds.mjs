import {today,validDate} from './series.mjs';

export const CDS_ID='tr-cds-5y-usd';
const directory='https://tacirler.com.tr/arastirma/tum-bultenler/';
const provider='Tacirler Yatırım · daily bulletin';

async function load(url,fetcher,signal){
  const response=await fetcher(url,{signal,redirect:'error'});
  if(!response.ok)throw Error('Tacirler bulletin returned HTTP '+response.status);
  const html=await response.text();
  if(html.length>3_000_000)throw Error('Unexpected Tacirler bulletin size.');
  return html;
}

export function readBulletin(html){
  // The dated heading identifies the report. Only opening quotes explicitly
  // attributed to Türkiye's five-year CDS belong to that observation date.
  const heading=html.match(/<h2\b[^>]*>\s*(\d{2})\.(\d{2})\.(\d{4})\s*<\/h2>\s*<h1\b[^>]*>\s*Günlük Bülten\s*<\/h1>/iu);
  if(!heading)return null;
  const date=heading[3]+'-'+heading[2]+'-'+heading[1];
  if(!validDate(date)||date>today())return null;
  const body=html.slice(heading.index).replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/g,' ').replace(/\s+/g,' ');
  const quote=body.match(/Türkiye(?:[’']nin)?\s+5\s+yıl(?:lık|\s+vadeli)\s+CDS\s+prim(?:i|leri)(?:\s+ise)?\s+güne\s+(\d{1,4}(?:[,.]\d{1,2})?)\s+baz\s+puandan\s+başl/iu);
  if(!quote)return null;
  return {date,value:Number(quote[1].replace(',','.')),availableDate:date};
}

export async function fetchTurkeyCds(def,{fetcher=fetch,signal=AbortSignal.timeout(25000),previousSeries}={}){
  if(previousSeries?.historyQuality?.includes('import')||previousSeries?.historyQuality==='user-first-release')
    throw Error('Existing imported CDS history is preserved.');
  const index=await load(directory,fetcher,signal);
  const links=[...new Set(Array.from(index.matchAll(/href=["'](?:https:\/\/tacirler\.com\.tr)?(\/gunluk-bulten--\d+)\/?["']/gi),m=>'https://tacirler.com.tr'+m[1]))].slice(0,4);
  const results=await Promise.allSettled(links.map(async url=>({url,point:readBulletin(await load(url,fetcher,signal))})));
  const dated=results.filter(r=>r.status==='fulfilled'&&r.value.point).map(r=>r.value).sort((a,b)=>a.point.date.localeCompare(b.point.date));
  if(!dated.length)throw Error('No dated Türkiye five-year CDS opening quote in the latest Tacirler bulletins. Cached data is preserved.');
  const previous=previousSeries?.source===provider?previousSeries:null;
  const history=new Map((previous?.observations||[]).map(p=>[p.date,p]));
  for(const {point} of dated)history.set(point.date,point);
  const observations=[...history.values()].sort((a,b)=>a.date.localeCompare(b.date));
  const latest=dated.at(-1);
  return {id:def.id,observations,source:provider,latestSource:provider,sourceUrl:latest.point.date===observations.at(-1).date?latest.url:previous.sourceUrl,historyQuality:'latest-revised',unit:def.unit,frequency:def.frequency,retrievedAt:new Date().toISOString(),missing:0,transform:'level'};
}

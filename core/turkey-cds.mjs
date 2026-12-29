import {today,validDate} from './series.mjs';

export const CDS_ID='tr-cds-5y-usd';
const directory='https://tacirler.com.tr/arastirma/tum-bultenler/';
const daily='https://tacirler.com.tr/arastirma/gunluk-bulten';
const provider='Tacirler Yatırım · daily bulletin';

async function load(url,fetcher,signal){
  const response=await fetcher(url,{signal:AbortSignal.any([signal,AbortSignal.timeout(7000)]),redirect:'error'});
  if(!response.ok){
    const failure=Error('Tacirler bulletin returned HTTP '+response.status);
    failure.stop=[401,402,403,429].includes(response.status);
    throw failure;
  }
  const html=await response.text();
  if(html.length>3_000_000)throw Error('Unexpected Tacirler bulletin size.');
  return html;
}

export function readBulletin(html){
  // The heading dates the REPORT, not a verified market fixing or publication
  // time. Approximate narrative quotes must retain that distinction.
  const visible=html.replace(/<!--[\s\S]*?-->/g,' ').replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
  const heading=visible.match(/<h2\b[^>]*>\s*(\d{2})\.(\d{2})\.(\d{4})\s*<\/h2>\s*<h1\b[^>]*>\s*Günlük Bülten\s*<\/h1>/iu);
  if(!heading)return null;
  const date=heading[3]+'-'+heading[2]+'-'+heading[1];
  if(!validDate(date)||date>today())return null;
  const body=visible.slice(heading.index).replace(/\s+/g,' ')
    .replace(/<\/?(?:p|div|h[1-6]|li|section|article|br)\b[^>]*>/gi,'\n')
    .replace(/<[^>]*>/g,' ').replace(/&nbsp;|&#160;/gi,' ')
    .replace(/&rsquo;|&#8217;/gi,'’').replace(/&#39;|&apos;/gi,"'");
  const attribution="Türkiye(?:[’']nin)?\\s+5\\s+yıl(?:lık|\\s+vadeli)\\s+CDS\\s+prim(?:i|leri)(?:\\s+ise)?";
  const number='(\\d{1,4}(?:[,.]\\d{1,2})?)';
  const opening=new RegExp('^'+attribution+'\\s+güne\\s+'+number+'\\s+baz\\s+puandan\\s+başlıyor[.!?]?$','iu');
  const approximate=new RegExp('^'+attribution+'\\s+'+number+'\\s+baz\\s+puan\\s+civarında(?:\\s+yatay\\s+seyrini\\s+sürdürüyor)?[.!?]?$','iu');
  // Match complete, explicitly attributed current-quote sentences. Do not fish
  // a number out of a historical comparison, change magnitude or quote range.
  const quotes=[];
  for(const sentence of body.split(/\n+|(?<=[.!?])\s+/u)){
    const text=sentence.trim().replace(/\s+/g,' ');
    const exact=opening.exec(text),rounded=approximate.exec(text),match=exact||rounded;
    if(match)quotes.push({value:Number(match[1].replace(',','.')),approximate:!exact});
  }
  const distinct=new Map(quotes.map(q=>[q.value+':'+q.approximate,q]));
  if(distinct.size!==1)return null;
  const quote=[...distinct.values()][0];
  // Legacy opening quotes retain their date-only availability convention.
  // Approximate report narrative does not establish even a release date.
  return {date,...quote,availableDate:quote.approximate?null:date,reportDate:date,
    observationDateBasis:quote.approximate?'report-date':'reported-opening',
    // A dated heading, HTTP Date/Last-Modified, and retrieval time are not
    // evidence of the bulletin's publication timestamp.
    sourcePublishedAt:null};
}

export async function fetchTurkeyCds(def,{fetcher=fetch,signal=AbortSignal.timeout(25000),previousSeries,now=new Date()}={}){
  if(previousSeries?.historyQuality?.includes('import')||previousSeries?.historyQuality==='user-first-release')
    throw Error('Existing imported CDS history is preserved.');
  const dated=[],seen=new Set();
  for(const listing of [directory,daily]){
    if(signal.aborted)throw Error('Refresh cancelled.');
    let index;
    try{index=await load(listing,fetcher,signal);}
    catch(error){
      if(signal.aborted)throw Error('Refresh cancelled.');
      if(error.stop)throw error;
      continue;
    }
    // Never fetch an arbitrary URL supplied by a listing. Try the dedicated
    // daily index when the general list is missing, outdated or unreadable.
    const links=[];
    for(const [,id] of index.matchAll(/\bhref\s*=\s*["'](?:https:\/\/tacirler\.com\.tr)?\/gunluk-bulten--(\d+)\/?(?:[?#][^"']*)?["']/gi)){
      if(seen.has(id))continue;
      seen.add(id);
      links.push('https://tacirler.com.tr/gunluk-bulten--'+id);
      if(links.length===4)break;
    }
    const results=await Promise.allSettled(links.map(async url=>({url,point:readBulletin(await load(url,fetcher,signal))})));
    if(signal.aborted)throw Error('Refresh cancelled.');
    for(const result of results)if(result.status==='fulfilled'&&result.value.point)dated.push(result.value);
    if(results.some(r=>r.status==='rejected'&&r.reason?.stop))break;
    if(dated.some(r=>Date.parse(r.point.date+'T00:00:00+03:00')>=new Date(now).getTime()-86400000))break;
  }
  dated.sort((a,b)=>a.point.date.localeCompare(b.point.date));
  if(!dated.length)throw Error('No dated Türkiye five-year CDS quote in the latest Tacirler bulletins. Cached data is preserved.');
  const previous=previousSeries?.source===provider?previousSeries:null;
  const history=new Map((previous?.observations||[]).map(p=>[p.date,p]));
  const seenAt=new Date(now).toISOString(), reports=new Map();
  for(const {url,point} of dated){
    const other=reports.get(point.date);
    if(other&&(other.value!==point.value||other.approximate!==point.approximate))
      throw Error('Conflicting CDS quotations for the same bulletin date. Cached data is preserved.');
    reports.set(point.date,point);
    const prior=history.get(point.date);
    const unchanged=prior?.value===point.value&&(prior.reportDate||prior.date)===point.reportDate
      &&(prior.approximate===undefined||prior.approximate===point.approximate)
      &&(!prior.observationDateBasis||prior.observationDateBasis===point.observationDateBasis);
    const validTimestamp=value=>typeof value==='string'&&/T.*(?:Z|[+-]\d{2}:\d{2})$/.test(value)
      &&Number.isFinite(Date.parse(value));
    // A clock correction must not reset when this unchanged point was first
    // seen. Freshness validation can separately flag inconsistent clocks.
    const sourceFirstSeenAt=unchanged&&validTimestamp(prior.sourceFirstSeenAt)?prior.sourceFirstSeenAt:seenAt;
    const sourcePublishedAt=unchanged&&validTimestamp(prior.sourcePublishedAt)&&Date.parse(prior.sourcePublishedAt)<=Date.parse(seenAt)?prior.sourcePublishedAt:point.sourcePublishedAt;
    history.set(point.date,{...point,sourcePublishedAt,sourceFirstSeenAt,sourceUrl:url});
  }
  const observations=[...history.values()].sort((a,b)=>a.date.localeCompare(b.date));
  const latest=observations.at(-1);
  const sourceUrl=latest.sourceUrl||(previous?.observations?.at(-1)?.date===latest.date?previous.sourceUrl:null);
  const providerWarning=(latest.approximate?'Approximate bulletin quote; date is the report date. ':'')
    +'Bulletin does not explicitly confirm USD contract terms or exact quote/publication times.';
  return {id:def.id,observations,source:provider,latestSource:provider,sourceUrl,providerWarning,
    historyQuality:'latest-revised',unit:def.unit,frequency:def.frequency,retrievedAt:seenAt,missing:0,transform:'level'};
}

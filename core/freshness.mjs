import {CDS_ID} from './turkey-cds.mjs';
import {DAY,validDate,latestObservation} from './series.mjs';
import {TREASURY_FIELDS} from './treasury.mjs';
import {expectedTreasuryDate} from './market-calendar.mjs';

const defSource=(catalogue,id)=>catalogue.find(k=>k.id===id)?.url;
const imported=s=>['user-first-release','import-revised'].includes(s?.historyQuality);
export function refreshableIds(catalogue,selected,cache){
  return [...new Set([...selected,'market','recession'])].filter(id=>{
    const def=catalogue.find(k=>k.id===id);
    return def&&['fred','sp500-pe','ssga','tacirler-cds','bundesbank','ecb','fmp'].includes(def.adapter)&&!imported(cache[id]);
  });
}
export function dueIds(catalogue,selected,cache,attempts=new Map(),now=Date.now()){
  return refreshableIds(catalogue,selected,cache).filter(id=>{
    if(id===CDS_ID)return now-Math.max(Date.parse(cache[id]?.retrievedAt)||0,attempts.get(id)||0)>=60*60_000;
    // GuruFocus has a 100-request monthly free tier. Normal daily checks
    // and 12-hour failure spacing stay below it in one running instance.
    if(id==='51'){
      const legacy=cache[id]?.sourceUrl&&cache[id].sourceUrl!==defSource(catalogue,id);
      const checked=legacy?0:Date.parse(cache[id]?.retrievedAt||'')||0;
      return now-checked>=24*3_600_000&&now-(attempts.get(id)||0)>=12*3_600_000;
    }
    const last=Math.max(Date.parse(cache[id]?.retrievedAt||'')||0,attempts.get(id)||0);
    return now-last>=(TREASURY_FIELDS[id]?60:23*60)*60_000;
  });
}
const instant=value=>{
  if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(value)||!validDate(value.slice(0,10)))return null;
  const time=Date.parse(value);return Number.isFinite(time)?time:null;
};
const latestPoint=series=>Array.isArray(series?.observations)
  ?latestObservation(series.observations)
  :series;
const normalizedUnit=value=>{
  const unit=String(value).trim().toLowerCase();
  return ['bps','bp','basis point','basis points'].includes(unit)?'basis-points'
    :['%','percent','percentage'].includes(unit)?'percent':unit;
};
function contextMismatch(def,series,point,source){
  const context={...def,...series,...point};
  if(def.id===CDS_ID){context.currency??='USD';context.tenorYears??=5;context.quoteType??='sovereign-cds';}
  for(const key of ['currency','tenorYears','quoteType','quoteConvention','unit']){
    if(source[key]==null||context[key]==null)continue;
    const normalize=key==='unit'?normalizedUnit:value=>String(value).trim().toLowerCase();
    if(normalize(source[key])!==normalize(context[key]))return key;
  }
  if(source.seriesId!=null&&source.seriesId!==def.id&&!(def.series||[]).includes(source.seriesId))return 'seriesId';
  return null;
}

/** Pure freshness assessment. A sourceObservation is independently verified
 * latest source evidence, not the cached point. Callers must explicitly assert
 * comparable:true after checking provider, instrument, dates, and units.
 * Retrieval time and report-day midnight are never publication timestamps.
 */
export function observationFreshness(def,seriesOrPoint,now=new Date(),{sourceObservation,comparable=false}={}){
  const time=now instanceof Date?now:new Date(now),milliseconds=time.getTime();
  const point=latestPoint(seriesOrPoint),date=point?.date;
  const base={observationDate:validDate(date)?date:null,sourceObservationDate:validDate(sourceObservation?.date)?sourceObservation.date:null,
    checkedAt:Number.isFinite(milliseconds)?time.toISOString():null,deadlineAt:null,availabilityBasis:null};
  const result=(status,stale,verified,reason,extra={})=>({...base,status,stale,verified,reason,...extra});
  if(!Number.isFinite(milliseconds))return result('unverified',null,false,'The inspection time is invalid.');
  if(seriesOrPoint?.coverageStatus==='unavailable')return result('unavailable',null,false,'The last provider attempt reported unavailable coverage. Cached values do not verify the latest source reading.');
  if(!point||!date)return result('missing',true,true,'No cached observation is available; source availability has not been established.');
  if(sourceObservation&&(!Number.isFinite(point.value)||!Number.isFinite(sourceObservation.value)))return result('unverified',null,false,'Finite numeric readings are required on both sides of a source comparison.');
  const today=new Intl.DateTimeFormat('en-CA',{timeZone:def.id===CDS_ID?'Europe/Istanbul':'UTC',year:'numeric',month:'2-digit',day:'2-digit'}).format(time);
  if(!validDate(date)||date>today||('value' in point&&!Number.isFinite(point.value)))return result('invalid',true,true,'The cached observation has an invalid date, future date, or nonnumeric value.');

  if(sourceObservation){
    const source=sourceObservation,mismatch=contextMismatch(def,seriesOrPoint,point,source);
    if(comparable!==true||mismatch)return result('unverified',null,false,mismatch?`The source ${mismatch} differs from the cached instrument; freshness cannot be compared.`:'Source comparability has not been established.');
    if(!validDate(source.date)||source.date>today||('value' in source&&!Number.isFinite(source.value)))return result('unverified',null,false,'The source observation has an invalid date, future date, or nonnumeric value.');
    const publication=instant(source.sourcePublishedAt),seen=instant(source.sourceFirstSeenAt);
    const sourceDayStart=Date.parse(source.date+(def.id===CDS_ID?'T00:00:00+03:00':'T00:00:00Z'));
    if((source.sourcePublishedAt!=null&&(publication===null||publication>milliseconds))||
       (source.sourceFirstSeenAt!=null&&(seen===null||seen>milliseconds))||
       (publication!==null&&publication<sourceDayStart)||(seen!==null&&seen<sourceDayStart)||
       (publication!==null&&seen!==null&&seen<publication))return result('unverified',null,false,'Source availability timestamps are invalid, in the future, or inconsistent with the observation date.');
    if(source.date<date)return result('unverified',null,false,'The supplied source observation is older than the cached observation.');
    if(source.date===date){
      if(Number.isFinite(source.value)&&Number.isFinite(point.value)&&Math.abs(source.value-point.value)>1e-9*Math.max(1,Math.abs(source.value),Math.abs(point.value)))
        return result('unverified',null,false,'The observation dates match but the values differ. Check rounding, revisions, approximation and quote conventions.');
      return result('source-current',false,true,'The cached observation matches the latest comparable source observation supplied for this check.');
    }
    if(def.id!==CDS_ID)return result('check-required',null,false,'A newer comparable source observation is available. Check the provider-specific refresh allowance before calling the app overdue.');
    if(publication!==null){
      const deadlineAt=new Date(publication+DAY).toISOString(),overdue=milliseconds>publication+DAY;
      return result(overdue?'overdue':'within-allowance',overdue,true,
        overdue?'A newer comparable CDS reading was published more than 24 hours ago.':'A newer comparable CDS reading is still within the 24-hour refresh allowance.',
        {deadlineAt,availabilityBasis:'source-publication'});
    }
    if(seen!==null&&milliseconds>seen+DAY)return result('overdue',true,true,
      'A newer comparable CDS reading was already seen more than 24 hours ago. This proves a minimum lag; the exact publication time remains unknown.',
      {availabilityBasis:'first-seen-lower-bound',lagAtLeastHours:(milliseconds-seen)/3_600_000});
    return result('unverified',null,false,'A newer comparable CDS reading exists, but its publication time is unknown. First retrieval cannot establish that the 24-hour allowance has not already elapsed.');
  }

  if(def.id===CDS_ID)return result('unverified',null,false,'The latest comparable source reading and publication time have not been verified. The bulletin date and retrieval time alone cannot establish a 24-hour refresh breach.');
  if(TREASURY_FIELDS[def.id]){
    const source=seriesOrPoint?.latestSource==='FRED'||(/^FRED\b/.test(seriesOrPoint?.source||''))?'fred':'treasury';
    const expectedDate=expectedTreasuryDate(time,{source});
    if(!expectedDate)return result('unverified',null,false,'The Treasury release-calendar expectation could not be calculated.');
    const check=date<expectedDate;
    return result(check?'check-required':'expected-gap',check?null:false,false,
      check?'The observation is older than the holiday-adjusted release expectation. Verify the latest source; publication delays and exceptional closures are not proof of an ingestion failure.'
        :'The observation is consistent with the holiday-adjusted release window. The latest published source reading has not been independently checked.',
      {expectedObservationDate:expectedDate,calendar:source==='fred'?'US H.15 with reporting allowance':'US Treasury market',calendarOnly:true});
  }
  const fallback={daily:7,weekly:21,monthly:65,quarterly:200,annual:550,yearly:550};
  const limit=Number.isFinite(def.freshnessDays)&&def.freshnessDays>=0?def.freshnessDays:fallback[def.frequency];
  if(!Number.isFinite(limit))return result('unverified',null,false,'No freshness threshold is configured for this release frequency.');
  const check=milliseconds-Date.parse(date)>limit*DAY;
  return result(check?'check-required':'within-cadence',check?null:false,false,
    check?`The observation exceeds this ${def.frequency||'series'} indicator's ${limit}-day review threshold; verify its publication calendar and source.`
      :`The observation is within this ${def.frequency||'series'} indicator's ${limit}-day review threshold. Source freshness has not been independently verified.`);
}

// Compatibility for callers displaying a "check freshness" hint. False does
// not certify source freshness; new UI and diagnostics should use the result
// above so that unverified CDS readings are never shown as verified current.
export function observationStale(def,date,now=new Date()){
  return ['missing','invalid','check-required','overdue'].includes(observationFreshness(def,date?{date}:null,now).status);
}

export function automaticIds(catalogue,state,cache,attempts,now){
  const selected=state.autoRefresh?state.selected:[];
  const due=dueIds(catalogue,[CDS_ID,...selected],cache,attempts,now);
  return state.autoRefresh?due:due.filter(id=>id===CDS_ID);
}

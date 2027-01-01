import {observationFreshness} from './freshness.mjs';
import {validDate,latestObservation} from './series.mjs';
import {CDS_ID} from './turkey-cds.mjs';

const adapters=new Set(['fred','sp500-pe','ssga','tacirler-cds','bundesbank','ecb','fmp']);
const qualities=new Set(['latest-revised','fred-first-release','user-first-release','import-revised','treasury-with-fred-first-release','fmp-snapshots']);
const coverageStates=new Set(['available','ready','complete','unavailable','collecting','insufficient']);
const date=s=>validDate(s)?s:null;
const timestamp=s=>typeof s==='string'&&/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.test(s)&&validDate(s.slice(0,10))&&Number.isFinite(Date.parse(s))?new Date(s).toISOString():null;

// Diagnostic links contain public paths only. Never echo credentials, query
// strings, fragments, provider errors, environment variables or arbitrary cache
// fields into a monitoring response.
function publicUrl(value,def){
  try{
    const url=new URL(value),canonical=new URL(def.url);
    if(url.protocol!=='https:'||url.username||url.password)return null;
    const configured=url.origin===canonical.origin&&url.pathname===canonical.pathname;
    const bulletin=def.id===CDS_ID&&url.origin==='https://tacirler.com.tr'&&/^\/gunluk-bulten--\d+\/?$/.test(url.pathname);
    const fred=url.origin==='https://fred.stlouisfed.org'&&(def.series||[]).some(id=>url.pathname==='/series/'+id);
    const treasury=url.origin==='https://home.treasury.gov'&&['/treasury-daily-interest-rate-xml-feed','/resource-center-data-chart-center/interest-rates','/resource-center-data-chart-center/interest-rates/pages/xml'].includes(url.pathname);
    const backupPE=def.adapter==='sp500-pe'&&((url.origin==='https://www.multpl.com'&&['/s-p-500-pe-ratio/table/by-year','/s-p-500-pe-ratio/table/by-month'].includes(url.pathname))||(url.origin==='https://testfol.io'&&url.pathname==='/charts/s-p-500-pe-ratio/table/by-month'));
    if(!configured&&!bulletin&&!fred&&!treasury&&!backupPE)return null;
    url.search='';url.hash='';return url.href;
  }catch{return null;}
}

function publicFreshness(value){
  const result={status:value.status,stale:[true,false,null].includes(value.stale)?value.stale:null,
    verified:value.verified===true,reason:value.reason,
    observationDate:date(value.observationDate),sourceObservationDate:date(value.sourceObservationDate),
    checkedAt:timestamp(value.checkedAt),deadlineAt:timestamp(value.deadlineAt),availabilityBasis:value.availabilityBasis};
  if(value.expectedObservationDate)result.expectedObservationDate=date(value.expectedObservationDate);
  if(value.calendar)result.calendar=value.calendar;
  if(value.calendarOnly===true)result.calendarOnly=true;
  if(Number.isFinite(value.lagAtLeastHours))result.lagAtLeastHours=value.lagAtLeastHours;
  return result;
}

/** A pure, allowlisted view of the existing cache. This function performs no I/O. */
export function kpiDiagnostics(catalogue,snapshot,build,now=new Date()){
  if(!(now instanceof Date)||!Number.isFinite(now.getTime()))throw Error('Invalid diagnostic inspection time.');
  const cache=snapshot?.cache||{},selected=new Set(Array.isArray(snapshot?.state?.selected)?snapshot.state.selected:[]);
  const names=new Set([...catalogue.map(k=>k.source),'FRED','Testfolio · trailing reported earnings','Testfolio and Multpl','Legacy P/E history / GuruFocus daily','Multpl / S&P reported earnings','U.S. Treasury','Imported CSV',
    'U.S. Treasury (recent) / FRED (history)','FRED (Treasury unavailable)','U.S. Treasury (cached; feed unavailable)']);
  for(const k of catalogue)if(k.symbol)names.add('Financial Modeling Prep · '+k.symbol);
  const kpis=catalogue.map(def=>{
    const series=cache[def.id],rows=Array.isArray(series?.observations)?series.observations:[];
    const valid=rows.filter(p=>p&&validDate(p.date)&&Number.isFinite(p.value));
    const last=latestObservation(rows);
    const legacyPE=def.id==='51'&&series?.sourceUrl?.startsWith('https://testfol.io/')?'Testfolio · trailing reported earnings':def.id==='51'&&series?.sourceUrl?.startsWith('https://www.multpl.com/')?'Multpl / S&P reported earnings':null;
    const sourceName=[series?.latestSource,series?.source,legacyPE,def.source].find(s=>names.has(s))||def.source;
    return {
      id:def.id,name:def.name,selected:selected.has(def.id),adapter:def.adapter,
      frequency:def.frequency,unit:def.unit,series:def.series,configuredSource:def.source,
      source:sourceName,sourceUrl:publicUrl(last?.sourceUrl,def)||publicUrl(series?.sourceUrl,def)||publicUrl(def.url,def),
      targetCurrency:def.currency||null,sourceCurrencyVerified:def.id===CDS_ID?false:null,
      observationCount:valid.length,invalidObservationCount:rows.length-valid.length,
      observationOrderValid:rows.every((p,i)=>validDate(p?.date)&&(i===0||p.date>rows[i-1]?.date)),
      value:Number.isFinite(last?.value)?last.value:null,observationDate:date(last?.date),
      approximate:last?.approximate===true,reportDate:date(last?.reportDate),
      observationDateBasis:['reported-opening','report-date'].includes(last?.observationDateBasis)?last.observationDateBasis:null,
      sourcePublishedAt:timestamp(last?.sourcePublishedAt),sourceFirstSeenAt:timestamp(last?.sourceFirstSeenAt),
      retrievedAt:timestamp(series?.retrievedAt),
      ...(def.id==='51'&&['automatic','manual'].includes(series?.refreshMode)?{refreshMode:series.refreshMode}:{}),
      historyQuality:qualities.has(series?.historyQuality)?series.historyQuality:null,
      imported:['user-first-release','import-revised'].includes(series?.historyQuality),
      refreshSupported:adapters.has(def.adapter),
      coverageStatus:coverageStates.has(series?.coverageStatus)?series.coverageStatus:null,
      hasProviderWarning:!!series?.providerWarning,
      freshness:publicFreshness(observationFreshness(def,series,now))
    };
  });
  const byStatus={};
  for(const k of kpis)byStatus[k.freshness.status]=(byStatus[k.freshness.status]||0)+1;
  return {
    schemaVersion:1,checkedAt:now.toISOString(),readOnly:true,sourceComparison:'not-performed',
    note:'Cached app readings only. Compare these with independently retrieved, equivalent source observations. A cache read does not verify current source data.',
    build:{version:build.version,commit:build.commit,source:build.source,builtAt:build.builtAt},
    coverage:{catalogue:kpis.length,withObservations:kpis.filter(k=>k.observationCount>0).length,
      withoutObservations:kpis.filter(k=>k.observationCount===0).length,
      providerUnavailable:kpis.filter(k=>k.coverageStatus==='unavailable').length,
      externallyVerified:0,byStatus},
    kpis
  };
}

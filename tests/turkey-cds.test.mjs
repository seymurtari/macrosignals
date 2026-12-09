import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseSeriesCSV,exportCSV,historyCoverage,historyWindow,today,addDays} from '../core/series.mjs';
import {automaticIds,observationStale,refreshableIds,dueIds} from '../core/freshness.mjs';
const read=p=>JSON.parse(readFileSync(new URL(p,import.meta.url),'utf8'));
const catalogue=read('../data/catalogue.json'), groups=read('../data/catalogue-groups.json'), sources=read('../data/sources.json');
const id='tr-cds-5y-usd', def=catalogue.find(k=>k.id===id);
const parse=(text,opts={})=>parseSeriesCSV(text,{...opts,indicatorId:id});
const now=s=>new Date(s+'T12:00:00Z');

test('CDS is a unique opt-in USD five-year level indicator in the existing credit group',()=>{
  assert.equal(catalogue.filter(k=>k.id===id).length,1);
  assert.equal(catalogue.filter(k=>k.rank===172).length,1);
  assert.equal(new Set(catalogue.map(k=>k.id)).size,catalogue.length);
  assert.equal(def.rank,172); assert.equal(def.currency,'USD'); assert.equal(def.frequency,'daily');
  assert.equal(def.unit,'basis points'); assert.equal(def.transform,'level'); assert.equal(def.adapter,'tacirler-cds');
  assert.equal(def.default,false); assert.equal(def.paidHint,false); assert.deepEqual(def.series,['Türkiye 5Y CDS']);
  assert.deepEqual(groups.filter(g=>g.ids.includes(id)).map(g=>g.id),['credit']);
  assert.equal(sources.filter(s=>s.id==='cbonds-cds').length,1);
  assert.equal(sources.filter(s=>s.id==='wgb-cds').length,1);
});
test('sorted numeric basis points, missing values and actual history boundaries',()=>{
  const parsed=parse('date,value\n2024-03-05,310.25\n2024-01-03,275.5\n2024-02-01,NA\n');
  assert.equal(parsed.missing,1); assert.deepEqual(parsed.observations.map(p=>p.value),[275.5,310.25]);
  assert.deepEqual(parsed.observations.map(p=>p.availableDate),[null,null]);
  const cov=historyCoverage(parsed.observations,240,'2024-03-06');
  assert.equal(cov.from,'2024-01-03'); assert.equal(cov.to,'2024-03-05'); assert.equal(cov.n,2);
  assert.equal(historyWindow(parsed.observations,'native',240,'2024-03-06').length,2);
  assert.deepEqual(parse(exportCSV(parsed.observations)).observations,parsed.observations);
});
test('reject raw or ambiguous quote columns, malformed rows, and negative/nonfinite CDS',()=>{
  for(const text of ['date,close\n2024-01-01,300','date,value,close\n2024-01-01,300,3','date,observation_date,value\n2024-01-01,2024-01-01,300','date,value,value\n2024-01-01,300,300','date,value\n2024-01-01,300,4'])assert.throws(()=>parse(text),/CDS/);
  assert.throws(()=>parse('date,value\n2024-01-01,-1'),/nonnegative/);
  assert.throws(()=>parse('date,value\n2024-01-01,Infinity'),/Invalid numeric/);
  assert.throws(()=>parse('date,value\n2024-02-30,300'),/Invalid date/);
  assert.throws(()=>parse('date,value\n2024-01-01,300\n2024-01-01,301'),/Duplicate/);
  assert.throws(()=>parse('date,value\n2024-01-01,NA'),/no numeric observations/);
});
test('future observation and availability rejected; first release requires genuine date assertion',()=>{
  const future=addDays(today(),1);
  assert.throws(()=>parse(`date,value\n${future},300`),/Future CDS/);
  assert.throws(()=>parse(`date,value,available_date\n2024-01-01,300,${future}`),/future/);
  assert.throws(()=>parse('date,value\n2024-01-01,300',{firstRelease:true}),/available_date/);
  assert.throws(()=>parse('date,value,available_date\n2024-01-01,300,2023-12-31',{firstRelease:true}),/Invalid available_date/);
  const p=parse('date,value,available_date\n2024-01-01,300,2024-01-02',{firstRelease:true});
  assert.equal(p.observations[0].availableDate,'2024-01-02');
});
test('freshness uses the reported Istanbul day, independently of retrieval time',()=>{
  assert.equal(observationStale(def,'2024-05-03',new Date('2024-05-03T21:00:00Z')),false);
  assert.equal(observationStale(def,'2024-05-03',new Date('2024-05-03T21:00:01Z')),true);
  for(const date of [undefined,'invalid','2024-05-10'])assert.equal(observationStale(def,date,now('2024-05-09')),true);
});
test('CDS automatically refreshes even unselected and honours retry and import protection',()=>{
  const time=Date.parse('2024-05-09T12:00Z'),state={selected:['2'],autoRefresh:false};
  assert.deepEqual(automaticIds(catalogue,state,{},new Map(),time),[id]);
  assert.deepEqual(automaticIds(catalogue,state,{},new Map([[id,time-3599999]]),time),[]);
  for(const historyQuality of ['import-revised','user-first-release'])
    assert.deepEqual(automaticIds(catalogue,state,{[id]:{historyQuality}},new Map(),time),[]);
});
test('provider reads only dated opening quotes, preserves history and does not advance stale dates',async()=>{
  const {fetchTurkeyCds,readBulletin}=await import('../core/turkey-cds.mjs');
  const bulletin='<h2>08.12.2025</h2><h1>Günlük Bülten</h1><p>Türkiye 5 yıl vadeli CDS primleri güne 293 baz puandan başlıyor.</p>';
  assert.equal(readBulletin(bulletin.replace('güne','dün')),null);
  assert.equal(readBulletin(bulletin.replace('08.12','31.02')),null);
  assert.equal(readBulletin(bulletin.replace('5 yıl','10 yıl')),null);
  const fetcher=async url=>new Response(url.endsWith('/')?'<a href="/gunluk-bulten--123">Bulletin</a>':bulletin);
  const first=await fetchTurkeyCds(def,{fetcher});
  assert.deepEqual(first.observations,[{date:'2025-12-08',value:293,availableDate:'2025-12-08'}]);
  const previousSeries={...first,observations:[...first.observations,{date:'2025-12-09',value:294}]};
  const repeat=await fetchTurkeyCds(def,{fetcher,previousSeries});
  assert.deepEqual(repeat.observations,previousSeries.observations);
  await assert.rejects(fetchTurkeyCds(def,{fetcher:async()=>new Response('maintenance'),previousSeries}),/No dated/);
});
test('provider ingests the next-day opening quote when Tacirler inserts “ise”',async()=>{
  const {fetchTurkeyCds,readBulletin}=await import('../core/turkey-cds.mjs');
  const bulletin=(date,quote)=>'<h2>'+date+'</h2><h1>Günlük Bülten</h1><p>'+quote+'</p>';
  const older=bulletin('08.12.2026','Türkiye 5 yıl vadeli CDS primleri güne 293 baz puandan başlıyor.');
  const newer=bulletin('09.12.2026','Türkiye 5 yıl vadeli CDS primleri ise güne 288 baz puandan başlıyor.');
  assert.equal(readBulletin(newer.replace('güne','günü').replace('başlıyor','kapattı')),null);
  assert.equal(readBulletin(newer.replace('5 yıl','10 yıl')),null);
  assert.equal(readBulletin(newer.replace('09.12.2026','31.12.2099')),null);
  const fetcher=async url=>new Response(url.endsWith('/')
    ? '<a href="/gunluk-bulten--5274">Newer</a><a href="/gunluk-bulten--5269">Older</a>'
    : url.endsWith('--5274')?newer:older);
  const series=await fetchTurkeyCds(def,{fetcher});
  assert.deepEqual(series.observations,[
    {date:'2026-12-08',value:293,availableDate:'2026-12-08'},
    {date:'2026-12-09',value:288,availableDate:'2026-12-09'}
  ]);
  assert.equal(series.sourceUrl,'https://tacirler.com.tr/gunluk-bulten--5274');
});
test('ordinary CSV parsing and existing freshness thresholds remain unchanged',()=>{
  assert.equal(parseSeriesCSV('date,spread\n2024-01-01,-0.25',{indicatorId:'2'}).observations[0].value,-0.25);
  assert.equal(parseSeriesCSV('date,a,b\n2024-01-01,1,2',{valueColumn:'b'}).observations[0].value,2);
  assert.equal(observationStale({id:'2',freshnessDays:7},'2024-05-03',now('2024-05-09')),false);
  assert.equal(observationStale({id:'2',freshnessDays:7},'2024-05-01',now('2024-05-09')),true);
  assert.equal(observationStale({id:'1',freshnessDays:7},'2024-05-03',new Date('2024-05-06T20:00:00Z')),false);
  assert.equal(observationStale({id:'1',freshnessDays:7},'2024-05-03',new Date('2024-05-06T22:00:00Z')),true);
});

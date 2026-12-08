import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {parseSeriesCSV,exportCSV,historyCoverage,historyWindow,today,addDays} from '../core/series.mjs';
import {observationStale,refreshableIds,dueIds} from '../core/freshness.mjs';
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
  assert.equal(def.unit,'basis points'); assert.equal(def.transform,'level'); assert.equal(def.adapter,'import');
  assert.equal(def.default,false); assert.equal(def.paidHint,true); assert.deepEqual(def.series,['13873']);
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
test('freshness follows completed UTC weekdays, not last import time',()=>{
  const friday='2024-05-03';
  for(const day of ['2024-05-03','2024-05-04','2024-05-05','2024-05-06','2024-05-07'])assert.equal(observationStale(def,friday,now(day)),false,day);
  assert.equal(observationStale(def,friday,now('2024-05-08')),true);
  assert.equal(observationStale(def,'2024-05-06',now('2024-05-09')),true);
  assert.equal(observationStale(def,'2024-05-08',now('2024-05-09')),false);
  assert.equal(observationStale(def,undefined,now('2024-05-09')),true);
  assert.equal(observationStale(def,'not-a-date',now('2024-05-09')),true);
  assert.equal(observationStale(def,'2024-05-10',now('2024-05-09')),true);
});
test('refresh scheduler never calls a non-entitled CDS source and preserves imported caches',()=>{
  const time=Date.parse('2024-05-09T12:00:00Z');
  for(const cache of [{},{[id]:{historyQuality:'import-revised',retrievedAt:'2024-01-01T12:00:00Z',observations:[{date:'2024-01-01',value:300}]}},{[id]:{historyQuality:'user-first-release'}}]){
    const original=structuredClone(cache);
    assert.ok(!refreshableIds(catalogue,[id,'2'],cache).includes(id));
    assert.ok(!dueIds(catalogue,[id,'2'],cache,new Map(),time).includes(id));
    assert.ok(dueIds(catalogue,[id,'2'],cache,new Map(),time).includes('2'));
    assert.deepEqual(cache,original);
  }
  assert.ok(!refreshableIds(catalogue,['2'],{'2':{historyQuality:'import-revised'}}).includes('2'));
});
test('ordinary CSV parsing and existing freshness thresholds remain unchanged',()=>{
  assert.equal(parseSeriesCSV('date,spread\n2024-01-01,-0.25',{indicatorId:'2'}).observations[0].value,-0.25);
  assert.equal(parseSeriesCSV('date,a,b\n2024-01-01,1,2',{valueColumn:'b'}).observations[0].value,2);
  assert.equal(observationStale({id:'2',freshnessDays:7},'2024-05-03',now('2024-05-09')),false);
  assert.equal(observationStale({id:'2',freshnessDays:7},'2024-05-01',now('2024-05-09')),true);
  assert.equal(observationStale({id:'1',freshnessDays:7},'2024-05-03',new Date('2024-05-06T20:00:00Z')),false);
  assert.equal(observationStale({id:'1',freshnessDays:7},'2024-05-03',new Date('2024-05-06T22:00:00Z')),true);
});

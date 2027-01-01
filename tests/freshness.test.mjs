import test from 'node:test';
import assert from 'node:assert/strict';
import {observationFreshness,observationStale,automaticIds} from '../core/freshness.mjs';
import {expectedTreasuryDate,isUSTreasuryBusinessDay,isFederalReserveReleaseDay} from '../core/market-calendar.mjs';

const CDS={id:'tr-cds-5y-usd',currency:'USD',unit:'basis points',frequency:'daily',freshnessDays:1,adapter:'tacirler-cds',series:['Türkiye 5Y CDS']};
const Treasury={id:'11',unit:'percent',frequency:'daily',freshnessDays:7,adapter:'fred',series:['DGS10']};
const at=iso=>new Date(iso);
const point=(date,value=280,extra={})=>({date,value,...extra});
const assessment=(sourceObservation,now='2026-12-29T08:00:00Z',extra={})=>observationFreshness(
  CDS,{observations:[point('2026-12-24')],...extra},at(now),{sourceObservation,comparable:true});

test('CDS report midnight and repeated retrieval cannot certify freshness or a refresh breach',()=>{
  for(const retrievedAt of ['2026-12-24T09:00:00Z','2026-12-29T07:59:59Z']){
    const series={observations:[point('2026-12-24',280,{sourcePublishedAt:'2026-12-24T09:00:00Z',sourceFirstSeenAt:'2026-12-24T09:05:00Z'})],retrievedAt};
    const result=observationFreshness(CDS,series,at('2026-12-29T08:00:00Z'));
    assert.equal(result.status,'unverified');assert.equal(result.verified,false);
    assert.equal(result.stale,null);assert.equal(result.deadlineAt,null);
  }
  assert.equal(observationStale(CDS,'2026-12-24',at('2026-12-29T08:00:00Z')),false);
});

test('CDS 24-hour allowance starts at verified source publication and includes the exact boundary',()=>{
  const source=point('2026-12-28',279,{sourcePublishedAt:'2026-12-28T09:30:00+03:00'});
  const within=assessment(source,'2026-12-29T06:30:00Z');
  assert.equal(within.status,'within-allowance');assert.equal(within.verified,true);
  assert.equal(within.deadlineAt,'2026-12-29T06:30:00.000Z');
  const overdue=assessment(source,'2026-12-29T06:30:00.001Z');
  assert.equal(overdue.status,'overdue');assert.equal(overdue.stale,true);
  assert.equal(overdue.availabilityBasis,'source-publication');
});

test('CDS source first-seen proves only minimum lag, and is never labelled publication',()=>{
  const firstSeen=point('2026-12-28',279,{sourceFirstSeenAt:'2026-12-28T08:00:00Z'});
  const boundary=assessment(firstSeen,'2026-12-29T08:00:00Z');
  assert.equal(boundary.status,'unverified');assert.equal(boundary.deadlineAt,null);
  const late=assessment(firstSeen,'2026-12-29T09:00:00Z');
  assert.equal(late.status,'overdue');assert.equal(late.verified,true);
  assert.equal(late.availabilityBasis,'first-seen-lower-bound');assert.equal(late.lagAtLeastHours,25);
  assert.equal(late.deadlineAt,null);
  assert.equal(assessment(point('2026-12-28')).status,'unverified');
});

test('comparable source dates can establish source-current over holidays without an invented refresh',()=>{
  const series={observations:[point('2026-12-24')],retrievedAt:'2026-12-24T10:00:00Z'};
  const same=observationFreshness(CDS,series,at('2026-12-28T08:00:00Z'),{sourceObservation:point('2026-12-24'),comparable:true});
  assert.equal(same.status,'source-current');assert.equal(same.verified,true);assert.equal(same.stale,false);
  const unknown=observationFreshness(CDS,series,at('2026-12-28T08:00:00Z'),{sourceObservation:point('2026-12-24')});
  assert.equal(unknown.status,'unverified');
  assert.equal(assessment(point('2026-12-23')).status,'unverified');
  assert.equal(assessment(point('2026-12-24',279)).status,'unverified');
});

test('verified source comparisons require numeric readings on both sides, including newer sources',()=>{
  const now=at('2026-12-29T08:00:00Z');
  for(const date of ['2026-12-24','2026-12-28']){
    const source={date,sourcePublishedAt:'2026-12-28T07:00:00Z'};
    const missingSource=observationFreshness(CDS,point('2026-12-24'),now,{sourceObservation:source,comparable:true});
    assert.equal(missingSource.status,'unverified');assert.equal(missingSource.verified,false);
    const missingApp=observationFreshness(CDS,{date:'2026-12-24'},now,{sourceObservation:{...source,value:280},comparable:true});
    assert.equal(missingApp.status,'unverified');assert.equal(missingApp.verified,false);
    for(const value of [null,NaN,Infinity,'280']){
      assert.equal(observationFreshness(CDS,point('2026-12-24'),now,{sourceObservation:{...source,value},comparable:true}).status,'unverified');
      assert.equal(observationFreshness(CDS,{date:'2026-12-24',value},now,{sourceObservation:{...source,value:280},comparable:true}).status,'unverified');
    }
  }
  assert.equal(observationStale(CDS,'2026-12-24',now),false);
  assert.equal(observationStale({id:'monthly',frequency:'monthly',freshnessDays:65},'2026-11-01',now),false);
});

test('malformed dates never leak objects and shared latest-observation selection ignores invalid dates',()=>{
  const now=at('2026-12-29T08:00:00Z'),rawDate={secret:'not a date'};
  const malformed=observationFreshness(CDS,{date:rawDate,value:280},now,{sourceObservation:{date:rawDate,value:280},comparable:true});
  assert.equal(malformed.observationDate,null);assert.equal(malformed.sourceObservationDate,null);
  assert.equal(JSON.stringify(malformed).includes('secret'),false);
  const sourceBad=observationFreshness(CDS,point('2026-12-24'),now,{sourceObservation:{date:['2026-12-24'],value:280},comparable:true});
  assert.equal(sourceBad.sourceObservationDate,null);assert.equal(sourceBad.status,'unverified');
  const series={observations:[point('2026-12-28'),point('invalid'),point('2026-12-24'),{date:rawDate,value:280}]};
  assert.equal(observationFreshness(CDS,series,now).observationDate,'2026-12-28');
  const emptyUnavailable=observationFreshness(CDS,{observations:[],coverageStatus:'unavailable'},now);
  assert.equal(emptyUnavailable.status,'unavailable');assert.equal(emptyUnavailable.verified,false);
});

test('reject source contract mismatches even when caller accidentally marks them comparable',()=>{
  for(const extra of [{currency:'EUR'},{tenorYears:10},{quoteType:'corporate-cds'},{unit:'percent'},{seriesId:'DGS10'}]){
    const result=assessment(point('2026-12-28',279,{sourcePublishedAt:'2026-12-28T07:00:00Z',...extra}));
    assert.equal(result.status,'unverified');assert.equal(result.verified,false);assert.equal(result.deadlineAt,null);
  }
  assert.equal(assessment(point('2026-12-28',279,{unit:'bps',currency:'USD',tenorYears:5,sourcePublishedAt:'2026-12-28T07:00:00Z'})).status,'overdue');
  assert.equal(assessment(point('2026-12-28',279,{quoteConvention:'ask'}),'2026-12-29T08:00:00Z',{quoteConvention:'mid'}).status,'unverified');
});

test('invalid, timezone-free, inconsistent and future source dates/times cannot verify a breach',()=>{
  const bad=[
    point('2026-02-30'),point('2026-12-30'),point('2026-12-28',Infinity),
    point('2026-12-28',279,{sourcePublishedAt:'2026-12-28'}),
    point('2026-12-28',279,{sourcePublishedAt:'2026-12-28T07:00:00'}),
    point('2026-12-28',279,{sourcePublishedAt:'2026-02-30T07:00:00Z'}),
    point('2026-12-28',279,{sourcePublishedAt:'2026-12-30T07:00:00Z'}),
    point('2026-12-28',279,{sourceFirstSeenAt:'2026-12-30T07:00:00Z'}),
    point('2026-12-28',279,{sourceFirstSeenAt:'invalid'}),
    point('2026-12-28',279,{sourcePublishedAt:'2025-12-28T07:00:00Z'}),
    point('2026-12-28',279,{sourceFirstSeenAt:'2025-12-28T07:00:00Z'}),
    point('2026-12-28',279,{sourcePublishedAt:'2026-12-28T08:00:00Z',sourceFirstSeenAt:'2026-12-28T07:00:00Z'})
  ];
  for(const source of bad){const result=assessment(source);assert.equal(result.status,'unverified');assert.equal(result.verified,false);assert.equal(result.deadlineAt,null);}
});

test('no data, invalid data and provider unavailable coverage remain distinct',()=>{
  assert.equal(observationFreshness(CDS,{observations:[]},at('2026-12-29T08:00Z')).status,'missing');
  for(const value of [point('2026-02-30'),point('2026-12-30'),point('2026-12-28',NaN)])
    assert.equal(observationFreshness(CDS,value,at('2026-12-29T08:00Z')).status,'invalid');
  assert.equal(assessment(point('2026-12-28'),'2026-12-29T08:00Z',{coverageStatus:'unavailable'}).status,'unavailable');
  assert.equal(observationFreshness(CDS,point('2026-12-28'),new Date('invalid')).status,'unverified');
  assert.equal(observationFreshness(CDS,{observations:[point('2026-12-28'),point('2026-12-24')]},at('2026-12-29T08:00Z')).observationDate,'2026-12-28');
});

test('Treasury Christmas weekend skips U.S. closures and keeps UK Boxing Day open',()=>{
  for(const date of ['2026-12-25','2026-12-26','2026-12-27'])assert.equal(isUSTreasuryBusinessDay(date),false);
  assert.equal(isUSTreasuryBusinessDay('2026-12-24'),true);
  assert.equal(isUSTreasuryBusinessDay('2026-12-28'),true);
  const series={observations:[point('2026-12-24',5.04)],latestSource:'U.S. Treasury'};
  for(const time of ['2026-12-25T22:00Z','2026-12-27T22:00Z','2026-12-28T21:59Z']){
    const result=observationFreshness(Treasury,series,at(time));
    assert.equal(result.status,'expected-gap');assert.equal(result.verified,false);
    assert.equal(result.expectedObservationDate,'2026-12-24');
  }
  const after=observationFreshness(Treasury,series,at('2026-12-28T22:00Z'));
  assert.equal(after.status,'check-required');assert.equal(after.expectedObservationDate,'2026-12-28');
  assert.equal(after.verified,false);assert.equal(after.stale,null);
});

test('FRED fallback reporting allowance differs from the direct Treasury feed',()=>{
  const series={observations:[point('2026-12-24',5.04)],latestSource:'FRED'};
  const morning=observationFreshness(Treasury,series,at('2026-12-29T05:00Z'));
  assert.equal(morning.status,'expected-gap');assert.equal(morning.expectedObservationDate,'2026-12-24');
  assert.equal(morning.calendar,'US H.15 with reporting allowance');
  const evening=observationFreshness(Treasury,series,at('2026-12-29T22:00Z'));
  assert.equal(evening.status,'check-required');assert.equal(evening.expectedObservationDate,'2026-12-28');
  assert.equal(observationFreshness(Treasury,{...series,latestSource:'U.S. Treasury'},at('2026-12-29T05:00Z')).status,'check-required');
});

test('New York release-window clock follows daylight saving time',()=>{
  assert.equal(expectedTreasuryDate(at('2026-03-06T21:59Z')),'2026-03-05');
  assert.equal(expectedTreasuryDate(at('2026-03-06T22:00Z')),'2026-03-06');
  assert.equal(expectedTreasuryDate(at('2026-03-09T20:59Z')),'2026-03-06');
  assert.equal(expectedTreasuryDate(at('2026-03-09T21:00Z')),'2026-03-09');
  assert.equal(expectedTreasuryDate(at('2026-11-02T21:59Z')),'2026-10-30');
  assert.equal(expectedTreasuryDate(at('2026-11-02T22:00Z')),'2026-11-02');
});

test('Good Friday early close and observed New Year holidays are not generic weekend arithmetic',()=>{
  assert.equal(isUSTreasuryBusinessDay('2026-04-03'),true);
  assert.equal(isUSTreasuryBusinessDay('2027-03-26'),false);
  assert.equal(isUSTreasuryBusinessDay('2027-01-01'),false);
  assert.equal(expectedTreasuryDate(at('2027-01-04T20:00Z')),'2026-12-31');
  assert.equal(isUSTreasuryBusinessDay('2027-01-18'),false);
  assert.equal(isUSTreasuryBusinessDay('2027-07-05'),false);
  assert.equal(isUSTreasuryBusinessDay('2027-12-24'),false);
  assert.equal(isUSTreasuryBusinessDay('2027-12-31'),true);
  assert.equal(isFederalReserveReleaseDay('2027-12-31'),false);
});

test('monthly and quarterly data use their configured cadence, not a daily refresh deadline',()=>{
  const monthly={id:'monthly',frequency:'monthly',freshnessDays:65};
  assert.equal(observationFreshness(monthly,point('2026-11-01'),at('2026-12-29T08:00Z')).status,'within-cadence');
  assert.equal(observationFreshness(monthly,point('2026-10-01'),at('2026-12-29T08:00Z')).status,'check-required');
  const quarterly={id:'quarterly',frequency:'quarterly'};
  assert.equal(observationFreshness(quarterly,point('2026-07-01'),at('2026-12-29T08:00Z')).status,'within-cadence');
  assert.equal(observationFreshness({id:'unknown'},point('2026-12-28'),at('2026-12-29T08:00Z')).status,'unverified');
});

test('freshness reporting does not change refresh scheduling or imported-data protection',()=>{
  const now=Date.parse('2026-12-29T08:00Z'),state={selected:[],autoRefresh:false};
  assert.deepEqual(automaticIds([CDS],state,{},new Map(),now),[CDS.id]);
  assert.deepEqual(automaticIds([CDS],state,{[CDS.id]:{retrievedAt:'2026-12-29T07:30:00Z'}},new Map(),now),[]);
  for(const historyQuality of ['user-first-release','import-revised'])assert.deepEqual(automaticIds([CDS],state,{[CDS.id]:{historyQuality}},new Map(),now),[]);
});

test('Selected P/E checks daily, retries failures twice daily and respects preferences and imports',()=>{
  const pe={id:'51',adapter:'sp500-pe'},state={selected:['51'],autoRefresh:true};
  const now=Date.parse('2026-12-29T12:00Z'),hour=3600000;
  const due=(series,attempt=0,settings=state)=>automaticIds([pe],settings,{'51':series},new Map([['51',attempt]]),now);
  assert.deepEqual(due(),['51']);
  assert.deepEqual(due({retrievedAt:new Date(now-24*hour+1).toISOString()}),[]);
  assert.deepEqual(due({retrievedAt:new Date(now-24*hour).toISOString()}),['51']);
  assert.deepEqual(due({},now-12*hour+1),[]);
  assert.deepEqual(due({},now-12*hour),['51']);
  assert.deepEqual(due({},0,{...state,autoRefresh:false}),[]);
  assert.deepEqual(due({},0,{...state,selected:[]}),[]);
  for(const historyQuality of ['user-first-release','import-revised'])assert.deepEqual(due({historyQuality}),[]);
});

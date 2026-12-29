import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {JSDOM} from 'jsdom';
import {kpiDiagnostics} from '../core/kpi-diagnostics.mjs';
import {createApp} from '../web/server.mjs';

const catalogue=JSON.parse(await readFile(new URL('../data/catalogue.json',import.meta.url),'utf8'));
const build={version:'0.1.1',commit:null,source:'unknown',builtAt:null};
const password='diagnostic-test-password-for-isolated-tests';
const secret='sensitive-provider-token-never-public';
const makeSnapshot=()=>({state:{selected:['11','tr-cds-5y-usd'],autoRefresh:true,privateNote:secret},cache:{
  '11':{source:'U.S. Treasury (recent) / FRED (history)',latestSource:'U.S. Treasury',sourceUrl:'https://home.treasury.gov/resource-center-data-chart-center/interest-rates/pages/xml?api_key='+secret,
    observations:[{date:'2026-12-24',value:5.04}],retrievedAt:'2026-12-29T05:00:00Z',historyQuality:'latest-revised'},
  'tr-cds-5y-usd':{source:'Tacirler Yatırım · daily bulletin',sourceUrl:'https://tacirler.com.tr/gunluk-bulten--5359?token='+secret+'#private',
    observations:[{date:'2026-12-28',value:280,approximate:true,reportDate:'2026-12-28',observationDateBasis:'report-date',sourcePublishedAt:null,sourceFirstSeenAt:'2026-12-28T09:00:00Z'}],
    retrievedAt:'2026-12-29T05:00:00Z',historyQuality:'latest-revised',providerWarning:secret,privateField:secret},
  [catalogue.find(k=>k.adapter==='fmp').id]:{observations:[],coverageStatus:'unavailable',providerWarning:secret}
}});

test('Diagnostics summarizes all cached KPIs and explicitly leaves source comparisons unverified',()=>{
  const snapshot=makeSnapshot(),before=structuredClone(snapshot);
  const result=kpiDiagnostics(catalogue,snapshot,build,new Date('2026-12-29T05:00:00Z'));
  assert.equal(result.coverage.catalogue,192);assert.equal(result.kpis.length,catalogue.length);
  assert.equal(result.coverage.withObservations,2);assert.equal(result.coverage.withoutObservations,190);
  assert.equal(result.coverage.providerUnavailable,1);assert.equal(result.coverage.externallyVerified,0);
  assert.equal(result.readOnly,true);assert.equal(result.sourceComparison,'not-performed');
  const cds=result.kpis.find(k=>k.id==='tr-cds-5y-usd');
  assert.equal(cds.value,280);assert.equal(cds.approximate,true);assert.equal(cds.observationDateBasis,'report-date');
  assert.equal(cds.sourcePublishedAt,null);assert.equal(cds.sourceFirstSeenAt,'2026-12-28T09:00:00.000Z');
  assert.equal(cds.freshness.status,'unverified');assert.equal(cds.sourceCurrencyVerified,false);
  assert.equal(cds.sourceUrl,'https://tacirler.com.tr/gunluk-bulten--5359');
  assert.equal(cds.hasProviderWarning,true);assert.equal(cds.selected,true);
  const treasury=result.kpis.find(k=>k.id==='11');
  assert.equal(treasury.source,'U.S. Treasury');assert.equal(treasury.value,5.04);
  assert.ok(!JSON.stringify(result).includes(secret));assert.ok(!JSON.stringify(result).includes('privateField'));
  assert.deepEqual(snapshot,before);
});

test('Diagnostics handles legacy and malformed cache fields without inventing dates or values',()=>{
  const snapshot=makeSnapshot();snapshot.cache['tr-cds-5y-usd']={observations:[{date:'bad',value:'280'}],sourceUrl:'https://user:password@tacirler.com.tr/private'};
  const result=kpiDiagnostics(catalogue,snapshot,build,new Date('2026-12-29T05:00:00Z'));
  const cds=result.kpis.find(k=>k.id==='tr-cds-5y-usd');
  assert.equal(cds.value,null);assert.equal(cds.observationDate,null);assert.equal(cds.invalidObservationCount,1);
  assert.equal(cds.sourcePublishedAt,null);assert.equal(cds.sourceFirstSeenAt,null);
  assert.equal(cds.freshness.status,'invalid');assert.ok(!JSON.stringify(result).includes('password'));
});

test('Diagnostics filters nested malformed data, secret paths and impossible timestamps',()=>{
  const snapshot=makeSnapshot();snapshot.state.selected={unexpected:secret};
  snapshot.cache['tr-cds-5y-usd']={observations:[{date:{token:secret},value:280,
    sourcePublishedAt:'2026-02-31T10:00:00Z',sourceFirstSeenAt:'2026-12-28T24:00:00Z',
    sourceUrl:'https://tacirler.com.tr/private/'+secret}],sourceUrl:'https://tacirler.com.tr/private/'+secret};
  const result=kpiDiagnostics(catalogue,snapshot,build,new Date('2026-12-29T05:00:00Z'));
  const cds=result.kpis.find(k=>k.id==='tr-cds-5y-usd');
  assert.equal(cds.observationDate,null);assert.equal(cds.freshness.observationDate,null);
  assert.equal(cds.sourcePublishedAt,null);assert.equal(cds.sourceFirstSeenAt,null);
  assert.equal(cds.sourceUrl,catalogue.find(k=>k.id===cds.id).url);assert.equal(cds.selected,false);
  assert.ok(!JSON.stringify(result).includes(secret));
});

test('Diagnostics uses the same latest dated point for the value, provenance and freshness',()=>{
  const snapshot=makeSnapshot();snapshot.cache['tr-cds-5y-usd'].observations.push({date:'2026-12-24',value:277});
  const result=kpiDiagnostics(catalogue,snapshot,build,new Date('2026-12-29T05:00:00Z'));
  const cds=result.kpis.find(k=>k.id==='tr-cds-5y-usd');
  assert.equal(cds.value,280);assert.equal(cds.approximate,true);
  assert.equal(cds.observationDate,'2026-12-28');assert.equal(cds.freshness.observationDate,cds.observationDate);
  assert.equal(cds.observationOrderValid,false);assert.equal(cds.observationCount,2);
});

test('Production diagnostic requires a valid session, rejects mutations, and performs no fetches or data writes',async()=>{
  const snapshot=makeSnapshot(),before=structuredClone(snapshot),calls={snapshot:0,fetch:0,update:0,putSeries:0};
  let failRead=false;
  const store={warnings:[],snapshot:async()=>{calls.snapshot++;if(failRead)throw Error(secret);return structuredClone(snapshot);},
    update:async()=>{calls.update++;throw Error('Unexpected write');},putSeries:async()=>{calls.putSeries++;throw Error('Unexpected write');},close:async()=>{}};
  const app=await createApp({env:{APP_PASSWORD:password,NODE_ENV:'production',APP_ORIGIN:'https://app.example.test',FMP_API_KEY:secret,FRED_API_KEY:secret},store,
    fetcher:async()=>{calls.fetch++;throw Error('Unexpected provider call');}});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+app.server.address().port,route=base+'/api/diagnostics/kpis';
  try{
    for(const cookie of ['', '__Host-ms_session=invalid']){
      const denied=await fetch(route,{headers:{Cookie:cookie}});assert.equal(denied.status,401);
    }
    assert.equal(calls.snapshot,0);
    const signedIn=await fetch(base+'/login',{method:'POST',redirect:'manual',headers:{Origin:'https://app.example.test','Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({password})});
    assert.equal(signedIn.status,303);const setCookie=signedIn.headers.get('set-cookie');
    assert.match(setCookie,/HttpOnly/);assert.match(setCookie,/Secure/);assert.match(setCookie,/SameSite=Strict/);
    const cookie=setCookie.split(';')[0];
    for(let i=0;i<2;i++){
      const response=await fetch(route,{headers:{Cookie:cookie}});assert.equal(response.status,200);
      assert.match(response.headers.get('cache-control'),/no-store/);assert.equal(response.headers.get('vary'),'Cookie');
      assert.equal(response.headers.get('access-control-allow-origin'),null);
      const body=await response.json();assert.equal(body.ok,true);assert.equal(body.result.kpis.length,192);
      assert.ok(!JSON.stringify(body).includes(secret));assert.ok(!JSON.stringify(body).includes(password));
    }
    const post=await fetch(route,{method:'POST',headers:{Cookie:cookie,Origin:'https://app.example.test','Content-Type':'application/json'},body:JSON.stringify({action:'refresh'})});
    assert.equal(post.status,405);assert.equal(post.headers.get('allow'),'GET');
    const cross=await fetch(route,{method:'POST',headers:{Cookie:cookie,Origin:'https://other.example.test','Content-Type':'application/json'},body:'{}'});assert.equal(cross.status,403);
    await new Promise(resolve=>setTimeout(resolve,30));
    assert.deepEqual(calls,{snapshot:2,fetch:0,update:0,putSeries:0});assert.deepEqual(snapshot,before);
    failRead=true;const failed=await fetch(route,{headers:{Cookie:cookie}});assert.equal(failed.status,503);assert.ok(!(await failed.text()).includes(secret));
  }finally{await app.close();}
});

test('Web settings show cached-data coverage through the GET diagnostic and handle expired sessions',async()=>{
  const bundle=await readFile(new URL('../dist-web/main.js',import.meta.url),'utf8');
  const snapshot=makeSnapshot(),sources=JSON.parse(await readFile(new URL('../data/sources.json',import.meta.url),'utf8'));
  snapshot.cache['tr-cds-5y-usd'].observations.push({date:'2026-12-24',value:277});
  const state={version:2,selected:['11','tr-cds-5y-usd'],mode:'latest',autoRefresh:false,theme:'light',rules:[],memberships:[],watchlists:[],trend:{ids:['11'],window:240,transform:'native'},lastRefresh:null};
  const calls=[];let expired=false;
  const dom=new JSDOM('<!doctype html><div id="root"></div>',{url:'https://app.example.test',runScripts:'outside-only',pretendToBeVisual:true});
  try{
    dom.window.ResizeObserver=class{constructor(cb){this.cb=cb;}observe(){this.cb([{contentRect:{width:390}}]);}disconnect(){}};
    dom.window.fetch=async(url,options={})=>{
      calls.push({url,method:options.method||'GET'});
      if(url==='/api/bootstrap')return Response.json({ok:true,result:{catalogue,sources,cache:snapshot.cache,state,platform:'web',warnings:[],version:'0.1.1',hasKey:false,secureVault:false}});
      if(url==='/api/diagnostics/kpis')return expired?Response.json({ok:false},{status:401}):Response.json({ok:true,result:kpiDiagnostics(catalogue,snapshot,build,new Date('2026-12-29T05:00:00Z'))});
      throw Error('Unexpected web request: '+url);
    };
    dom.window.eval(bundle);
    const wait=async check=>{for(let i=0;i<100;i++){if(check())return;await new Promise(r=>setTimeout(r,20));}assert.fail('Expected UI did not appear');};
    const button=text=>[...dom.window.document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);
    await wait(()=>button('Settings & backup'));
    const tile=dom.window.document.querySelector('[data-tile-id="tr-cds-5y-usd"]');
    assert.match(tile.querySelector('strong').textContent,/≈ 280/);assert.match(tile.textContent,/Dec 28, 2026/);
    tile.querySelector('[aria-haspopup="dialog"]').click();await wait(()=>dom.window.document.querySelector('#detail-title'));
    assert.match(dom.window.document.querySelector('.detail-list').textContent,/Target currencyUSD · source denomination unverified/);
    dom.window.document.querySelector('[aria-label="Close indicator details"]').click();
    await wait(()=>!dom.window.document.querySelector('#detail-title'));button('Settings & backup').click();
    await wait(()=>button('Check cached data'));button('Check cached data').click();
    await wait(()=>dom.window.document.querySelector('.kpi-diagnostics [role=status]'));
    assert.match(dom.window.document.querySelector('.kpi-diagnostics').textContent,/2 of 192/);
    assert.deepEqual(calls.at(-1),{url:'/api/diagnostics/kpis',method:'GET'});
    assert.equal(calls.filter(c=>c.url.includes('refresh')).length,0);
    expired=true;button('Check cached data').click();
    await wait(()=>dom.window.document.querySelector('.kpi-diagnostics [role=alert]'));
    assert.match(dom.window.document.querySelector('.kpi-diagnostics [role=alert]').textContent,/Session expired/);
  }finally{dom.window.close();}
});

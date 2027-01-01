import {readBuildInfo} from './build-info.mjs';
import {createFmpKpis} from '../core/fmp-kpis.mjs';
import http from 'node:http';
import {createFmpConnection} from '../core/fmp.mjs';
import {readFile} from 'node:fs/promises';
import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {fileURLToPath} from 'node:url';
import {createStore} from './store.mjs';
import {validatedPatch,restorePreferences} from '../core/settings.cjs';
import {fetchMetric} from '../core/providers.mjs';
import {automaticIds} from '../core/freshness.mjs';
import {kpiDiagnostics} from '../core/kpi-diagnostics.mjs';
import {parseSeriesCSV,exportCSV,latestObservation} from '../core/series.mjs';
const readJSON=async p=>JSON.parse(await readFile(new URL(p,import.meta.url),'utf8'));
const catalogue=await readJSON('../data/catalogue.json'),sources=await readJSON('../data/sources.json');
const defaults={version:2,selected:catalogue.filter(k=>k.default).map(k=>k.id),mode:'latest',autoRefresh:false,theme:'light',rules:[],memberships:[],watchlists:[],trend:{ids:['1','2','3'],window:240,transform:'zscore'},lastRefresh:null};
const equal=(a,b)=>timingSafeEqual(createHash('sha256').update(a).digest(),createHash('sha256').update(b).digest());
const loginPage=`<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>MacroSignals sign in</title><link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=1"><link rel="icon" type="image/png" href="/apple-touch-icon.png?v=1"><style>body{font:17px system-ui;background:#eef3f5;color:#193b42;margin:0;display:grid;place-items:center;min-height:100vh}main{width:min(85vw,360px);padding:28px;background:white;border-radius:20px}input,button{box-sizing:border-box;width:100%;padding:14px;margin-top:12px;font:inherit;border-radius:8px;border:1px solid #aebfc4}button{background:#17665f;color:white}p{line-height:1.5}</style></head><body><main><h1>MacroSignals</h1><p>Your private macroeconomic research workspace.</p><form method="post" action="/login"><label>Workspace password<input name="password" type="password" autocomplete="current-password" required autofocus></label><button>Sign in</button></form></main></body></html>`;
export async function createApp({env=process.env,fetcher=fetch,store:givenStore}={}){
  const build=await readBuildInfo();
  const fmpKpis=createFmpKpis({apiKey:env.FMP_API_KEY||'',fetcher});
  const fmp=createFmpConnection({apiKey:env.FMP_API_KEY||'',fetcher});
  const hasGuruFocusKey=!!env.GURUFOCUS_API_KEY?.trim();
  const password=env.APP_PASSWORD||'';
  if(password.length<20)throw Error('Set APP_PASSWORD in Secrets to a unique password of at least 20 characters.');
  const production=env.NODE_ENV==='production'||env.REPLIT_DEPLOYMENT==='1';
  const origin=env.APP_ORIGIN?new URL(env.APP_ORIGIN).origin:null;
  if(production&&(!origin||!origin.startsWith('https://')))throw Error('Set APP_ORIGIN to the exact HTTPS published address.');
  const store=givenStore||await createStore(defaults,{...env,NODE_ENV:production?'production':env.NODE_ENV});
  const signature=value=>createHmac('sha256',password).update('macrosignals-session:'+value).digest('hex');
  const cookieName=production?'__Host-ms_session':'ms_session';
  const cookie=(value,maxAge)=>`${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${production?'; Secure':''}`;
  const authenticated=req=>{const token=(req.headers.cookie||'').split('; ').find(v=>v.startsWith(cookieName+'='))?.slice(cookieName.length+1)||'';const [expires,sig]=token.split('.');return /^\d+$/.test(expires||'')&&Number(expires)>Date.now()&&Number(expires)<Date.now()+8*86400000&&!!sig&&equal(sig,signature(expires));};
  let attempts=0,attemptWindow=Date.now(),workers=0,autoRunning=false,closed=false;
  const refreshAttempts=new Map(),inFlight=new Map();
  const shutdown=new AbortController();
  async function runAutoRefresh(){
    if(closed||autoRunning)return;
    autoRunning=true;
    try{
      const {state,cache}=await store.snapshot();
      const due=automaticIds(catalogue,state,cache,refreshAttempts);
      for(const id of due){
        if(closed)break;
        if(id==='51'&&!hasGuruFocusKey)continue;
        // A manual refresh can finish while an earlier KPI in this batch runs.
        if(inFlight.has(id)||!automaticIds(catalogue,state,cache,refreshAttempts).includes(id))continue;
        try{await api('refresh-one',{id},true);}catch(e){console.warn(`Auto-refresh ${id}: ${e.message}`);}
      }
    }catch(e){console.warn(`Auto-refresh check: ${e.message}`);}
    finally{autoRunning=false;}
  }
  async function refreshOne(def,automatic){
    const {state,cache}=await store.snapshot(),previousSeries=cache[def.id];
    const imported=series=>['user-first-release','import-revised'].includes(series?.historyQuality);
    if(imported(previousSeries))throw Error('Imported history is preserved. Remove it or select a different series.');
    const options={previousSeries,mode:state.mode};
    let series;
    if(def.adapter==='fmp'){
      try{
        series=await fmpKpis.fetchMetric(def,options);
        if(def.fmpMetric==='basketBreadth'){
          const last=series.observations.at(-1);
          if(!last)throw Error('No common date with 200 sessions for all six companies.');
          if(last.date<(latestObservation(previousSeries?.observations)?.date||''))
            throw Error('FMP returned older basket data. Last reading retained.');
        }
      }catch(error){
        // Failure is an attempt, never a new retrieval of the cached prices.
        series={id:def.id,observations:[],historyQuality:'latest-revised',source:'Financial Modeling Prep · '+def.symbol,
          sourceUrl:def.url,unit:def.unit,frequency:def.frequency,retrievedAt:null,missing:0,...previousSeries,
          coverageStatus:'unavailable',coverageNote:error.message+' Any previous observations are preserved.',providerWarning:error.message};
      }
    }else{
      series=await fetchMetric(def,{...options,apiKey:env.FRED_API_KEY||'',guruFocusApiKey:env.GURUFOCUS_API_KEY||'',fetcher,
        signal:AbortSignal.any([shutdown.signal,AbortSignal.timeout(55000)])},new Map());
    }
    if(closed)throw Error('Server is shutting down.');
    if(def.id==='51')series.refreshMode=automatic?'automatic':'manual';
    await store.putSeries(def.id,series);
    if(series.coverageStatus==='unavailable')throw Error(series.providerWarning);
    await store.update({lastRefresh:new Date().toISOString()});
    return series;
  }
  async function body(req,limit=13000000){let size=0;const chunks=[];for await(const part of req){size+=part.length;if(size>limit)throw Error('Upload exceeds the allowed size.');chunks.push(part);}return Buffer.concat(chunks).toString('utf8');}
  const send=(res,status,data,type='application/json')=>{res.writeHead(status,{'Content-Type':type});res.end(type==='application/json'?JSON.stringify(data):data);};
  const api=async(name,arg,automatic=false)=>{
    if(name==='fmp-check')return fmp.inspect();
    if(name==='bootstrap'){
      let snapshot=await store.snapshot();
      const {state,cache}=snapshot,pe=cache['51'];
      // Revalidate legacy P/E rows once to record their refresh provenance.
      // Honor selection, the enable switch, import protection and retry limits.
      const schedulingCache=pe&&(!pe.refreshMode||pe.sourceUrl!==catalogue.find(k=>k.id==='51').url)?{...cache,'51':{...pe,retrievedAt:null}}:cache;
      if(hasGuruFocusKey&&automaticIds(catalogue,state,schedulingCache,refreshAttempts).includes('51')){
        // Autoscale may suspend timers as soon as the HTTP response finishes.
        // Join any running check and return its new snapshot on the first load.
        // Slow providers must not hold up the entire dashboard indefinitely.
        let timer;
        try{
          const refreshed=await Promise.race([
            api('refresh-one',{id:'51'},true),
            new Promise(resolve=>{timer=setTimeout(()=>resolve(null),6500);})
          ]);
          if(refreshed)snapshot=await store.snapshot();
        }catch(e){console.warn('Auto-refresh 51:',e.message);}
        finally{clearTimeout(timer);}
      }
      setTimeout(runAutoRefresh,0).unref();
      return {catalogue,sources,...snapshot,state:restorePreferences(snapshot.state,defaults),hasKey:!!env.FRED_API_KEY,hasGuruFocusKey,secureVault:false,warnings:store.warnings,version:build.version,build,platform:'web'};}
    if(name==='save'){const state=await store.update(validatedPatch(arg));if(arg?.autoRefresh)setTimeout(runAutoRefresh,0).unref();return state;}
    if(name==='refresh-one'){
      const def=catalogue.find(k=>k.id===arg?.id);if(!def||!['fred','sp500-pe','ssga','tacirler-cds','bundesbank','ecb','fmp'].includes(def.adapter))throw Error('This KPI requires CSV import.');
      const pending=inFlight.get(def.id);
      if(pending)return pending;
      // All callers on this server await the same write and see the same outcome.
      const operation=refreshOne(def,automatic).finally(()=>{
        refreshAttempts.set(def.id,Date.now());
        inFlight.delete(def.id);
      });
      inFlight.set(def.id,operation);
      return operation;
    }
    if(name==='import'){
      const def=catalogue.find(k=>k.id===arg?.id);if(!def)throw Error('Unknown indicator.');
      // An explicit import must win over any request that started earlier.
      await inFlight.get(def.id)?.catch(()=>{});
      if(typeof arg.text!=='string'||Buffer.byteLength(arg.text)>12000000)throw Error('CSV must be smaller than 12 MB.');
      const parsed=parseSeriesCSV(arg.text,{firstRelease:!!arg.firstRelease,indicatorId:def.id});
      const series={id:def.id,...parsed,historyQuality:arg.firstRelease?'user-first-release':'import-revised',source:'Imported CSV',sourceUrl:'',unit:def.unit,frequency:def.frequency,retrievedAt:new Date().toISOString(),transform:'already-in-displayed-units'};
      await store.putSeries(def.id,series);return series;
    }
    if(name==='export-series'){const {cache}=await store.snapshot();const rows=arg==='51-legacy'?cache['51']?.peLegacyObservations:cache[arg]?.observations;if(!Array.isArray(rows))throw Error('Load data before exporting.');return exportCSV(rows);}
    if(name==='restore-settings'){if(arg?.application!=='MacroSignals')throw Error('Choose a MacroSignals settings export.');return store.update(validatedPatch(arg.settings));}
    if(name==='backtest'){
      if(workers>=2)throw Error('An analysis is already running. Try again shortly.');
      const snapshot=await store.snapshot();workers++;
      try{return await new Promise((resolve,reject)=>{
        const worker=new Worker(new URL('../core/worker.mjs',import.meta.url),{workerData:{...arg,catalogue,cache:snapshot.cache},resourceLimits:{maxOldGenerationSizeMb:256}});
        let settled=false;const finish=(error,result)=>{if(settled)return;settled=true;clearTimeout(timer);worker.terminate();error?reject(error):resolve({analysis:result,version:build.version,settings:snapshot.state,observations:snapshot.cache,catalogue});};
        const timer=setTimeout(()=>finish(Error('Analysis timed out. Choose fewer predictors.')),90000);
        worker.once('message',m=>finish(m.ok?null:Error(m.error),m.result));worker.once('error',()=>finish(Error('Analysis worker failed.')));worker.once('exit',()=>finish(Error('Analysis stopped before completion.')));
      });}finally{workers--;}
    }
    throw Error('Unknown operation.');
  };
  // no-referrer makes native form POST origins opaque (Origin: null).
  // same-origin preserves login/logout origin checks without disclosing referrers to other sites.
  const server=http.createServer(async(req,res)=>{
    res.setHeader('Cache-Control','no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','same-origin');res.setHeader('X-Frame-Options','DENY');
    res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
    if(production)res.setHeader('Strict-Transport-Security','max-age=31536000');
    try{
      const url=new URL(req.url,'http://localhost');
      // Home-screen icon discovery must work before sign-in.
      if(url.pathname==='/apple-touch-icon.png'&&req.method==='GET')return send(res,200,await readFile(new URL('../dist-web/apple-touch-icon.png',import.meta.url)),'image/png');
      if(url.pathname==='/healthz'&&req.method==='GET')return send(res,200,{ok:true});
      if(req.method==='POST'){
        const expected=origin||`http://${req.headers.host}`;
        if(req.headers.origin!==expected||req.headers['sec-fetch-site']==='cross-site')return send(res,403,{ok:false,error:'Request origin rejected. Open the application at its configured address.'});
      }
      if(url.pathname==='/login'&&req.method==='GET')return send(res,200,loginPage,'text/html');
      if(url.pathname==='/login'&&req.method==='POST'){
        if(Date.now()-attemptWindow>60000){attempts=0;attemptWindow=Date.now();}
        if(++attempts>10)return send(res,429,'Too many sign-in attempts. Wait one minute.','text/plain');
        const submitted=new URLSearchParams(await body(req,4096)).get('password')||'';
        if(!equal(submitted,password))return send(res,401,'Incorrect password. Go back and try again.','text/plain');
        const expires=String(Date.now()+7*86400000);res.setHeader('Set-Cookie',cookie(expires+'.'+signature(expires),7*86400));res.writeHead(303,{Location:'/'});return res.end();
      }
      if(!authenticated(req)){if(url.pathname.startsWith('/api/'))return send(res,401,{ok:false,error:'Session expired. Reload and sign in.'});res.writeHead(303,{Location:'/login'});return res.end();}
      if(url.pathname==='/api/diagnostics/kpis'){
        if(req.method!=='GET'){res.setHeader('Allow','GET');return send(res,405,{ok:false,error:'This diagnostic endpoint only supports GET.'});}
        // Do not call bootstrap: bootstrap intentionally schedules ingestion.
        // Snapshot is read-only for both local and PostgreSQL stores.
        res.setHeader('Cache-Control','private, no-store');res.setHeader('Vary','Cookie');
        try{return send(res,200,{ok:true,result:kpiDiagnostics(catalogue,await store.snapshot(),build)});}
        catch{return send(res,503,{ok:false,error:'The cached KPI diagnostic is unavailable.'});}
      }
      if(url.pathname==='/api/version'){
        if(req.method!=='GET'){res.setHeader('Allow','GET');return send(res,405,{ok:false,error:'GET required.'});}
        return send(res,200,{ok:true,result:build});
      }
      if(url.pathname==='/logout'&&req.method==='POST'){res.setHeader('Set-Cookie',cookie('',0));res.writeHead(303,{Location:'/login'});return res.end();}
      if(url.pathname.startsWith('/api/')&&req.method==='POST'){
        if(!req.headers['content-type']?.startsWith('application/json'))return send(res,415,{ok:false,error:'JSON required.'});
        return send(res,200,{ok:true,result:await api(url.pathname.slice(5),JSON.parse(await body(req)))});
      }
      const files={'/':['index.html','text/html'],'/index.html':['index.html','text/html'],'/main.js':['main.js','text/javascript'],'/main.css':['main.css','text/css']};
      if(req.method==='GET'&&files[url.pathname]){const [file,type]=files[url.pathname];return send(res,200,await readFile(new URL('../dist-web/'+file,import.meta.url)),type);}
      return send(res,404,{ok:false,error:'Not found.'});
    }catch(error){const message=/database|password|connection|relation|SQL|certificate/i.test(error.message)?'Storage connection failed. Check the database configuration.':error.message;return send(res,400,{ok:false,error:message});}
  });
  server.requestTimeout=120000;server.headersTimeout=15000;
  const timer=setInterval(runAutoRefresh,60000);timer.unref();
  return {server,close:async()=>{closed=true;shutdown.abort();clearInterval(timer);server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await store.close();}};
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const {server}=await createApp();server.listen(Number(process.env.PORT||3000),'0.0.0.0',()=>console.log('MacroSignals web server ready.'));
}

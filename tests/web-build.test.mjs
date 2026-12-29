import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFile,mkdir,mkdtemp,readFile,rename,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {identifySource,snapshotStamp,sourceFingerprint} from '../scripts/web-source.mjs';
import {readBuildInfo} from '../web/build-info.mjs';
import {createApp} from '../web/server.mjs';

const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
async function temp(t){
  // Nested under the ignored build directory for normal esbuild module resolution.
  const parent=join(import.meta.dirname,'../dist-web');
  await mkdir(parent,{recursive:true});
  const dir=await mkdtemp(join(parent,'test-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  return dir;
}

test('Real web build stamps clean Git, refuses dirty or stale source and clears obsolete metadata on failure',async t=>{
  const dir=await temp(t);
  const path=name=>join(dir,name);
  for(const folder of ['web','src','assets','scripts','core','data'])await mkdir(path(folder));
  for(const name of ['scripts/web-source.mjs','scripts/build-web.mjs','web/build-info.mjs','src/index.html',
    'assets/apple-touch-icon.png','package-lock.json','tsconfig.json','.gitignore'])
    await copyFile(new URL('../'+name,import.meta.url),path(name));
  await writeFile(path('src/web-main.tsx'),'console.log("fixture");');
  await writeFile(path('core/runtime.mjs'),'export const value=1;');
  await writeFile(path('package.json'),JSON.stringify({version:'3.2.1-test'}));
  const git=(...args)=>execFileSync('git',args,{cwd:dir,encoding:'utf8'}).trim();
  const build=(stamp='')=>execFileSync(process.execPath,['scripts/build-web.mjs'],{
    cwd:dir,stdio:'pipe',env:{...process.env,MACROSIGNALS_SOURCE:stamp}});
  const manifest=path('dist-web/build-info.json');
  const integrityPath=path('dist-web/source-info.json');
  const read=async()=>JSON.parse(await readFile(manifest,'utf8'));
  assert.equal(identifySource(dir,'').commit,null); // no inheritance from parent
  git('init','-q');
  git('add','.');
  git('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--no-gpg-sign','-qm','fixture');
  const commit=git('rev-parse','HEAD');
  const start=Date.now();
  build();
  const info=await read();
  assert.deepEqual(info,{version:'3.2.1-test',commit,source:'git',builtAt:info.builtAt});
  assert.ok(Date.parse(info.builtAt)>=start&&Date.parse(info.builtAt)<=Date.now());
  const {readBuildInfo:readFixtureBuild}=await import(pathToFileURL(path('web/build-info.mjs')).href);
  assert.deepEqual(await readFixtureBuild(),info);
  // A source edit after building must not claim that the old artifact identifies
  // the running server, even when package.json's version has not changed.
  await writeFile(path('core/runtime.mjs'),'export const value=2;');
  assert.deepEqual(await readFixtureBuild(),{version:'3.2.1-test',commit:null,source:'unknown',builtAt:null});
  await writeFile(path('core/runtime.mjs'),'export const value=1;');
  assert.deepEqual(await readFixtureBuild(),info);
  const integrity=await readFile(integrityPath,'utf8');
  await rm(integrityPath);
  assert.equal((await readFixtureBuild()).commit,null);
  await writeFile(integrityPath,integrity);
  const mismatched=JSON.parse(integrity);
  mismatched.build.commit='b'.repeat(40);
  await writeFile(integrityPath,JSON.stringify(mismatched));
  assert.equal((await readFixtureBuild()).commit,null);
  await writeFile(integrityPath,integrity);
  const stamp=snapshotStamp(dir);
  await writeFile(path('src/extra.ts'),'new');
  assert.deepEqual(identifySource(dir,stamp),{commit:null,source:'dirty'});
  assert.throws(()=>snapshotStamp(dir),/clean Git/);
  await rm(path('src/extra.ts'));
  await rename(path('.git'),path('saved-git'));
  build(stamp);
  const snapshot=await read();
  assert.deepEqual(snapshot,{...info,source:'snapshot',builtAt:snapshot.builtAt});
  for(const value of ['',commit,'unsafe-value',stamp+'x'])
    assert.deepEqual(identifySource(dir,value),{commit:null,source:'unknown'});
  await writeFile(path('src/web-main.tsx'),'console.log("changed");');
  build(stamp);
  assert.equal((await read()).commit,null);
  await rm(path('src/web-main.tsx'));
  assert.throws(()=>build());
  await assert.rejects(read(),{code:'ENOENT'});
  await assert.rejects(readFile(integrityPath,'utf8'),{code:'ENOENT'});
});

test('The server allowlists metadata and handles missing, damaged or inconsistent manifests safely',async t=>{
  const dir=await temp(t),file=join(dir,'build-info.json');
  const info={version:pkg.version,commit:'a'.repeat(40),source:'git',builtAt:'2026-12-28T09:12:34.000Z'};
  const unavailable={version:pkg.version,commit:null,source:'unknown',builtAt:null};
  const integrityPath=join(dir,'source-info.json');
  const integrity={build:info,sourceDigest:sourceFingerprint()};
  assert.deepEqual(await readBuildInfo(file),unavailable);
  await writeFile(integrityPath,JSON.stringify(integrity));
  await writeFile(file,JSON.stringify({...info,APP_PASSWORD:'private'}));
  assert.deepEqual(await readBuildInfo(file),info);
  await writeFile(file,'{');
  assert.deepEqual(await readBuildInfo(file),unavailable);
  for(const change of [{version:'wrong'},{commit:'secret'},{source:'other'},{source:'dirty'},{builtAt:'invalid'}]){
    await writeFile(file,JSON.stringify({...info,...change}));
    assert.deepEqual(await readBuildInfo(file),unavailable);
  }
  await writeFile(file,JSON.stringify(info));
  for(const badIntegrity of [{...integrity,sourceDigest:'wrong'},{...integrity,sourceDigest:'a'.repeat(64)},{...integrity,build:{...info,builtAt:'2026-12-27T09:12:34.000Z'}}]){
    await writeFile(integrityPath,JSON.stringify(badIntegrity));
    assert.deepEqual(await readBuildInfo(file),unavailable);
  }
});

test('Private diagnostic uses production login, ignores runtime stamps and never touches workspace data',async t=>{
  const origin='https://example.invalid',password='private-fixture-password-123';
  let reads=0;
  const store={snapshot:async()=>{reads++;throw Error('Unexpected read');},close:async()=>{}};
  const env={APP_PASSWORD:password,APP_ORIGIN:origin,NODE_ENV:'production',MACROSIGNALS_SOURCE:'bad',FMP_API_KEY:'hidden'};
  const app=await createApp({env,store});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  t.after(()=>app.close());
  const url='http://127.0.0.1:'+app.server.address().port;
  const info=await readBuildInfo();
  const get=Cookie=>fetch(url+'/api/version',{headers:{Cookie},redirect:'manual'});
  for(const cookie of ['','__Host-ms_session=forged']){
    const denied=await get(cookie);
    assert.equal(denied.status,401);
    assert.equal(denied.headers.get('cache-control'),'no-store');
    assert.deepEqual(Object.keys(await denied.json()).sort(),['error','ok']);
  }
  assert.deepEqual(await (await fetch(url+'/healthz')).json(),{ok:true});
  const login=await fetch(url+'/login',{method:'POST',headers:{Origin:origin},body:new URLSearchParams({password}),redirect:'manual'});
  assert.equal(login.status,303);
  const token=login.headers.get('set-cookie');
  assert.match(token,/^__Host-ms_session=.*HttpOnly; SameSite=Strict;.*Secure/);
  const Cookie=token.split(';')[0];
  const response=await get(Cookie);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.equal(response.headers.get('access-control-allow-origin'),null);
  assert.equal(response.headers.get('x-content-type-options'),'nosniff');
  assert.deepEqual(await response.json(),{ok:true,result:info});
  assert.equal((await fetch(url+'/build-info.json',{headers:{Cookie}})).status,404);
  assert.equal((await fetch(url+'/source-info.json',{headers:{Cookie}})).status,404);
  for(const [Origin,status] of [[origin,405],['https://elsewhere.invalid',403]]){
    const r=await fetch(url+'/api/version',{method:'POST',headers:{Origin,Cookie}});
    assert.equal(r.status,status);
  }
  assert.equal(reads,0);
});

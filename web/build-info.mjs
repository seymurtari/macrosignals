import {readFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {sourceFingerprint} from '../scripts/web-source.mjs';

const manifest=new URL('../dist-web/build-info.json',import.meta.url);
const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
export const version=pkg.version;

// Only these fields may enter authenticated responses. Never guess a commit
// from runtime environment variables, a parent checkout or the current time.
export async function readBuildInfo(file=manifest){
  try{
    const info=JSON.parse(await readFile(file,'utf8'));
    const {commit,source,builtAt}=info;
    const known=['git','snapshot'].includes(source)&&typeof commit==='string'&&/^[a-f0-9]{40}$/.test(commit);
    const absent=['dirty','unknown'].includes(source)&&commit===null;
    const integrityPath=join(dirname(file instanceof URL?fileURLToPath(file):file),'source-info.json');
    const integrity=JSON.parse(await readFile(integrityPath,'utf8'));
    const matchesBuild=['version','commit','source','builtAt'].every(key=>integrity.build?.[key]===info[key]);
    const matchesSource=typeof integrity.sourceDigest==='string'&&/^[a-f0-9]{64}$/.test(integrity.sourceDigest)&&integrity.sourceDigest===sourceFingerprint();
    if(info.version===version&&(known||absent)&&typeof builtAt==='string'&&new Date(builtAt).toISOString()===builtAt&&matchesBuild&&matchesSource)
      return {version,commit,source,builtAt};
  }catch{/* A missing or damaged manifest must not take the workspace offline. */}
  return {version,commit:null,source:'unknown',builtAt:null};
}

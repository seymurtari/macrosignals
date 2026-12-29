import {build} from 'esbuild';
import {identifySource,sourceFingerprint} from './web-source.mjs';
import {version} from '../web/build-info.mjs';
import {mkdir,rm,readFile,writeFile,copyFile} from 'node:fs/promises';
await mkdir('dist-web',{recursive:true});
const manifest='dist-web/build-info.json';
const integrity='dist-web/source-info.json';
await rm(manifest,{force:true});
await rm(integrity,{force:true});
const source=identifySource();
const sourceDigest=sourceFingerprint();
await build({entryPoints:['src/web-main.tsx'],bundle:true,outfile:'dist-web/main.js',format:'iife',target:['chrome110','safari16'],minify:true});
const html=(await readFile('src/index.html','utf8')).replace("connect-src 'none'","connect-src 'self'").replace("form-action 'none'","form-action 'self'");
await writeFile('dist-web/index.html',html.replace('</head>','<link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png?v=1"><link rel="icon" type="image/png" href="/apple-touch-icon.png?v=1"></head>'));
await copyFile('assets/apple-touch-icon.png','dist-web/apple-touch-icon.png');
const after=identifySource();
if(after.commit!==source.commit||after.source!==source.source||sourceFingerprint()!==sourceDigest)throw Error('Source changed during web build. Retry the build.');
const info={version,...source,builtAt:new Date().toISOString()};
// Bind the public record to the exact server/frontend inputs. This private
// sibling is never served; a missing or mismatched record fails closed.
await writeFile(integrity,JSON.stringify({build:info,sourceDigest})+'\n');
await writeFile(manifest,JSON.stringify(info)+'\n');
console.log('Built mobile web interface.',JSON.stringify(info));

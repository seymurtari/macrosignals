import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const unknown={commit:null,source:'unknown'};

// Bind an optional Git-less build to the same web inputs as a clean checkout.
// Only a digest and the full commit travel to the builder, never file contents.
export function sourceFingerprint(dir=root){
  const hash=createHash('sha256');
  function add(name){
    const bytes=readFileSync(join(dir,name));
    hash.update(JSON.stringify([name,bytes.length])).update(bytes);
  }
  function walk(path){
    const items=readdirSync(join(dir,path),{withFileTypes:true});
    for(const item of items.sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)){
      const name=path+'/'+item.name;
      if(item.isDirectory())walk(name);
      else if(item.isFile())add(name);
      else throw Error('Unexpected file type in web source.');
    }
  }
  for(const name of ['package.json','package-lock.json','tsconfig.json','assets/apple-touch-icon.png'])add(name);
  for(const path of ['core','data','scripts','src','web'])walk(path);
  return hash.digest('hex');
}

export function identifySource(dir=root,stamp=process.env.MACROSIGNALS_SOURCE){
  // Never pick up an enclosing repository or let a supplied stamp override Git.
  if(existsSync(join(dir,'.git'))){
    const git=(...args)=>execFileSync('git',['--git-dir=.git','--work-tree=.',...args],
      {cwd:dir,encoding:'utf8',stdio:['ignore','pipe','ignore'],timeout:5000}).trim();
    try{
      const commit=git('rev-parse','--verify','HEAD^{commit}');
      if(!/^[a-f0-9]{40}$/.test(commit))return unknown;
      if(git('status','--porcelain','--untracked-files=normal'))return {commit:null,source:'dirty'};
      return {commit,source:'git'};
    }catch(error){if(error.code!=='ENOENT')return unknown;}
  }
  if(typeof stamp==='string'&&/^[0-9a-f]{40}:[0-9a-f]{64}$/.test(stamp)){
    const [commit,digest]=stamp.split(':');
    try{
      if(digest===sourceFingerprint(dir))return {commit,source:'snapshot'};
    }catch{return unknown;}
  }
  return unknown;
}

export function snapshotStamp(dir=root){
  const {commit,source}=identifySource(dir);
  if(source!=='git')throw Error('A clean Git checkout is required to prepare a snapshot.');
  const digest=sourceFingerprint(dir);
  const after=identifySource(dir);
  if(after.source!=='git'||after.commit!==commit)throw Error('Source changed while preparing a snapshot.');
  return commit+':'+digest;
}

if(process.argv[1]===fileURLToPath(import.meta.url))console.log(snapshotStamp());

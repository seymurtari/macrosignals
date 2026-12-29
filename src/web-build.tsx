import React,{useState} from 'react';
import type {BuildInfo,Reply} from './types';

export function WebBuild({build}:{build:BuildInfo}){
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState('');
  async function check(){
    setBusy(true);
    setMessage('');
    try{
      const response=await fetch('/api/version',{cache:'no-store'});
      if(response.status===401){setMessage('Session expired. Reload and sign in.');return;}
      const {ok,result}:Reply<BuildInfo>=await response.json();
      if(!response.ok||!ok||!result)throw Error();
      if(result.commit!==build.commit||result.builtAt!==build.builtAt||
         result.version!==build.version||result.source!==build.source)
        setMessage('The server build has changed. Reload to see the new version.');
      else if(!result.commit)setMessage('The server cannot identify this commit.');
      else setMessage('The live server matches the build shown here.');
    }catch{setMessage('Could not check the server. Try again.');}
    finally{setBusy(false);}
  }
  return <section className="web-build" aria-label="Web build">
    <h3>Web build</h3>
    <dl className="detail-list">
      <dt>App version</dt><dd>{build.version}</dd>
      <dt>Git commit</dt><dd><code>{build.commit??(build.source==='dirty'?'Uncommitted changes':'Unknown')}</code>
        {build.source==='snapshot'&&' (snapshot)'}</dd>
      <dt>Built (UTC)</dt><dd>{build.builtAt?<time dateTime={build.builtAt}>{build.builtAt.replace('T',' ').slice(0,-1)}</time>:'Unknown'}</dd>
    </dl>
    <button type="button" disabled={busy} onClick={check}>{busy?'Checking…':'Check live version'}</button>
    <p role="status">{message}</p>
  </section>;
}

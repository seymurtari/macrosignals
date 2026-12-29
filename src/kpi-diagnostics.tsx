import React,{useState} from 'react';

type Snapshot={checkedAt:string;coverage:{catalogue:number;withObservations:number;withoutObservations:number;providerUnavailable:number;externallyVerified:number}};
export function KpiDiagnostics(){
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null),[pending,setPending]=useState(false),[error,setError]=useState('');
  async function inspect(){
    setPending(true);setError('');
    try{
      const response=await fetch('/api/diagnostics/kpis',{method:'GET',credentials:'same-origin',cache:'no-store',redirect:'error'});
      if(response.status===401)throw Error('Session expired. Reload and sign in.');
      if(!response.ok)throw Error('The cached data check is unavailable.');
      const body=await response.json();
      if(!body.ok||body.result?.readOnly!==true||!Number.isInteger(body.result?.coverage?.catalogue))throw Error('The cached data check returned an unexpected response.');
      setSnapshot(body.result);
    }catch(e){setSnapshot(null);setError(e instanceof Error?e.message:'The cached data check failed.');}
    finally{setPending(false);}
  }
  return <section className="kpi-diagnostics" aria-labelledby="kpi-diagnostics-title">
    <h3 id="kpi-diagnostics-title">KPI data check</h3>
    <p className="fine-print">Inspect the stored readings and dates. This check does not fetch market data or start a refresh.</p>
    <div className="row"><button type="button" onClick={inspect} disabled={pending}>{pending?'Reading cache…':'Check cached data'}</button><a className="text-button" href="/api/diagnostics/kpis" target="_blank" rel="noopener noreferrer">Open diagnostic JSON</a></div>
    {snapshot&&<p role="status" className="fine-print">{snapshot.coverage.withObservations} of {snapshot.coverage.catalogue} indicators have observations; {snapshot.coverage.withoutObservations} have none; {snapshot.coverage.providerUnavailable} report unavailable provider coverage. External source comparison is still required. Checked {new Date(snapshot.checkedAt).toLocaleString()}.</p>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}

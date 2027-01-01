// Read-only provider access test. No secrets in output and no cache writes.
import {fetchValuation} from '../core/valuations.mjs';
import {readFile} from 'node:fs/promises';
const key=process.env.GURUFOCUS_API_KEY||'';
if(!key.trim()){
 console.error('GURUFOCUS_API_KEY is missing. Add an entitled API token privately in Secrets.');
 process.exitCode=2;
}else{
 try{
  const catalogue=JSON.parse(await readFile(new URL('../data/catalogue.json',import.meta.url),'utf8'));
  const result=await fetchValuation(catalogue.find(k=>k.id==='51'),{guruFocusApiKey:key});
  const last=result.observations.at(-1);
  console.log(JSON.stringify({id:'51',source:result.latestSource,latestDate:last.date,latestValue:last.value,rows:result.observations.length,retrievedAt:result.retrievedAt,historyQuality:result.historyQuality}));
 }catch(error){
  // The adapter intentionally uses fixed sanitized error messages.
  console.error(error.message);process.exitCode=1;
 }
}

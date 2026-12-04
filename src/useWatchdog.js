import {useEffect,useState} from 'react';
import {WATCHDOG_POLL_MS} from './watchdog.js';

const EMPTY = {available:false,stale:true,received_at:null,age_s:null,snapshot:null,error:null,loaded:false};

// Consulta /api/watchdog. Si el puente aún no expone el endpoint (404) o no
// responde, la vista lo dice con claridad; no se completa con datos falsos.
export function useWatchdog({enabled=true,intervalMs=WATCHDOG_POLL_MS}={}){
  const [state,setState]=useState(EMPTY);
  useEffect(()=>{
    if(!enabled){setState(EMPTY);return;}
    let stopped=false,timer;
    async function tick(){
      const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),3000);
      let delay=intervalMs;
      try{
        const response=await fetch('/api/watchdog',{signal:controller.signal,cache:'no-store'});
        if(response.status===404){
          delay=15000;
          if(!stopped)setState(old=>({...EMPTY,error:'no_endpoint',loaded:true,received_at:old.received_at,snapshot:old.snapshot,available:old.available,stale:true}));
          return;
        }
        if(!response.ok)throw new Error(`HTTP ${response.status}`);
        const body=await response.json();
        if(!stopped)setState({...EMPTY,...body,error:null,loaded:true});
      }catch(error){
        delay=10000;
        if(!stopped)setState(old=>({...old,error:error.name==='AbortError'?'timeout':String(error.message||error),loaded:true,stale:true}));
      }finally{
        clearTimeout(timeout);
        if(!stopped)timer=setTimeout(tick,delay);
      }
    }
    tick();
    return ()=>{stopped=true;clearTimeout(timer);};
  },[enabled,intervalMs]);
  return state;
}

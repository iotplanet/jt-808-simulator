import {useEffect,useMemo,useRef} from 'react';
import {useViewContext,useViewState} from './view-state';

/** Only the mounted view polls. Cached values are scoped to the exact query. */
export function useProjectPoll<T>(load:()=>Promise<T>,deps:unknown[],onError:(error:unknown)=>void,period=1000,key='poll',enabled=true){
 const scope=useMemo(()=>({}),deps),context=useViewContext();
 const query=JSON.stringify(deps.slice(1));
 const [value,setValue]=useViewState<{query:string;result:T}|undefined>(key,undefined,'data');
 const read=useRef(load);read.current=load;
 const error=useRef(onError);error.current=onError;
 useEffect(()=>{
  if(!enabled)return;
  let alive=true;let timer:ReturnType<typeof setTimeout>;
  async function poll(){
   try{const request=read.current;const result=await (context?context.store.query(context.scope,`${key}:${query}`,request):request());if(alive)setValue({query,result});}
   catch(e){if(alive)error.current(e);}
   finally{if(alive)timer=setTimeout(poll,period);}
  }
  void poll();return()=>{alive=false;clearTimeout(timer);};
 },[scope,context,key,enabled]);
 return value?.query===query?value.result:undefined;
}

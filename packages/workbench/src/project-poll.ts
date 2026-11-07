import {useEffect,useMemo,useRef,useState} from 'react';

/** One read at a time, scoped to the selected run, terminal and page. */
export function useProjectPoll<T>(load:()=>Promise<T>,deps:unknown[],onError:(error:unknown)=>void,period=1000){
 const scope=useMemo(()=>({}),deps);
 const [value,setValue]=useState<{scope:object;result:T}>();
 const read=useRef(load);read.current=load;
 const error=useRef(onError);error.current=onError;
 useEffect(()=>{
  let alive=true;let timer:ReturnType<typeof setTimeout>;
  async function poll(){
   try{const result=await read.current();if(alive)setValue({scope,result});}
   catch(e){if(alive)error.current(e);}
   finally{if(alive)timer=setTimeout(poll,period);}
  }
  void poll();return()=>{alive=false;clearTimeout(timer);};
 },[scope]);
 return value?.scope===scope?value.result:undefined;
}

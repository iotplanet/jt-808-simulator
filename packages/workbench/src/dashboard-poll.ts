/** Visible-only, serial sampling. Disposal fences late responses; a visibility
 * epoch also rejects a read that began before the page was hidden. */
export function startDashboardPolling<T>({load,onValue,onError,onGap,visibility,period=5000,schedule=(fn,ms)=>setTimeout(fn,ms),cancel=timer=>clearTimeout(timer)}:{load:()=>Promise<T>;onValue:(value:T)=>void;onError:(error:unknown)=>void;onGap:()=>void;visibility:Pick<Document,'hidden'|'addEventListener'|'removeEventListener'>;period?:number;schedule?:(fn:()=>void,ms:number)=>ReturnType<typeof setTimeout>;cancel?:(timer:ReturnType<typeof setTimeout>)=>void}){
 let disposed=false,inFlight=false,epoch=0,timer:ReturnType<typeof setTimeout>|undefined;
 const clear=()=>{if(timer!==undefined){cancel(timer);timer=undefined;}};
 const read=async()=>{
  clear();if(disposed||inFlight||visibility.hidden)return;
  inFlight=true;const requestEpoch=epoch;
  try{const value=await load();if(!disposed&&!visibility.hidden&&epoch===requestEpoch)onValue(value);}
  catch(error){if(!disposed&&!visibility.hidden&&epoch===requestEpoch){onGap();onError(error);}}
  finally{inFlight=false;if(!disposed&&!visibility.hidden)timer=schedule(()=>void read(),period);}
 };
 const change=()=>{epoch++;clear();onGap();if(!visibility.hidden)void read();};
 visibility.addEventListener('visibilitychange',change);void read();
 return {refresh:()=>void read(),stop:()=>{disposed=true;epoch++;clear();visibility.removeEventListener('visibilitychange',change);}};
}

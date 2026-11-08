/** Visible-only, serial sampling. Tab changes pause the same sampler so in-flight
 * reads remain serial; disposal and visibility epochs fence late responses. */
export function startDashboardPolling<T>({load,onValue,onError,onGap,visibility,active=true,period=5000,schedule=(fn,ms)=>setTimeout(fn,ms),cancel=timer=>clearTimeout(timer)}:{load:()=>Promise<T>;onValue:(value:T)=>void;onError:(error:unknown)=>void;onGap:()=>void;visibility:Pick<Document,'hidden'|'addEventListener'|'removeEventListener'>;active?:boolean;period?:number;schedule?:(fn:()=>void,ms:number)=>ReturnType<typeof setTimeout>;cancel?:(timer:ReturnType<typeof setTimeout>)=>void}){
 let enabled=active,disposed=false,inFlight=false,epoch=0,timer:ReturnType<typeof setTimeout>|undefined;
 const visible=()=>enabled&&!visibility.hidden;
 const clear=()=>{if(timer!==undefined){cancel(timer);timer=undefined;}};
 const read=async()=>{
  clear();if(disposed||inFlight||!visible())return;
  inFlight=true;const requestEpoch=epoch;
  try{const value=await load();if(!disposed&&visible()&&epoch===requestEpoch)onValue(value);}
  catch(error){if(!disposed&&visible()&&epoch===requestEpoch){onGap();onError(error);}}
  finally{inFlight=false;if(!disposed&&visible())timer=schedule(()=>void read(),period);}
 };
 const change=()=>{epoch++;clear();onGap();if(visible())void read();};
 visibility.addEventListener('visibilitychange',change);void read();
 return {refresh:()=>void read(),setActive:(next:boolean)=>{if(disposed||enabled===next)return;enabled=next;change();},stop:()=>{disposed=true;epoch++;clear();visibility.removeEventListener('visibilitychange',change);}};
}

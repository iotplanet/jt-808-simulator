import {createContext,useCallback,useContext,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {Dispatch,ReactNode,SetStateAction} from 'react';
import {ViewStateStore,type ViewScope} from './view-state-store';

interface Context {store:ViewStateStore;scope:ViewScope}
const ViewContext=createContext<Context|null>(null);
export const useViewContext=()=>useContext(ViewContext);
export function ViewStateProvider({store,children}:{store:ViewStateStore;children:ReactNode}){const context=useMemo(()=>({store,scope:store.scope([])}),[store]);return <ViewContext.Provider value={context}>{children}</ViewContext.Provider>;}
export function ViewStateScope({name,children}:{name:string;children:ReactNode}){const parent=useViewContext();const context=useMemo(()=>parent?{store:parent.store,scope:parent.store.scope([...parent.scope.path,name])}:null,[parent,name]);return <ViewContext.Provider value={context}>{children}</ViewContext.Provider>;}

export function useViewState<T=undefined>(key:string):[T|undefined,Dispatch<SetStateAction<T|undefined>>];
export function useViewState<T>(key:string,initial:T|(()=>T),kind?:'state'|'data'):[T,Dispatch<SetStateAction<T>>];
export function useViewState<T>(key:string,initial?:T|(()=>T),kind:'state'|'data'='state'){
 const context=useViewContext();
 const init=()=>{const cached=context?.store.read<T>(context.scope,key);return {key,scope:context?.scope,value:cached?cached.value:typeof initial==='function'?(initial as ()=>T)():initial};};
 const [record,setRecord]=useState(init);let current=record;
 if(record.key!==key||record.scope!==context?.scope){current=init();setRecord(current);}
 const latest=useRef(current);latest.current=current;
 const set=useCallback((action:SetStateAction<T|undefined>)=>{if(context&&!context.scope.valid||latest.current.key!==key||latest.current.scope!==context?.scope)return;const value=typeof action==='function'?(action as (value:T|undefined)=>T|undefined)(latest.current.value):action;if(Object.is(value,latest.current.value))return;const next={key,scope:context?.scope,value};latest.current=next;context?.store.write(context.scope,key,value,kind);setRecord(next);},[context,key,kind]);
 return [current.value,set] as const;
}
export function useViewRef<T>(key:string,initial:T){
 const context=useViewContext();
 const ref=useMemo(()=>{const cached=context?.store.read<T>(context.scope,key);return {current:cached?cached.value:initial};},[context,key]);
 useLayoutEffect(()=>()=>{context?.store.write(context.scope,key,ref.current);},[context,key,ref]);return ref;
}

/** Capture native scroll boxes; nested tools and editors manage their own scope. */
export function ViewScrollBoundary({children}:{children:ReactNode}){
 const context=useViewContext(),root=useRef<HTMLDivElement>(null);
 const positions=useMemo(()=>context?.store.read<Record<string,{top:number;left:number}>>(context.scope,'scroll')?.value??{},[context]);
 useLayoutEffect(()=>{
  const element=root.current;if(!element)return;const restored=new Set<string>(),attempts=new WeakMap<Element,{top:number;left:number}>();let frame=0;
  const identity=(node:HTMLElement)=>{const parts:string[]=[];while(node!==element&&node.parentElement){parts.unshift(`${node.tagName}:nth-child(${[...node.parentElement.children].indexOf(node)+1})`);node=node.parentElement;}return `:scope > ${parts.join(' > ')}`;};
  const belongs=(node:HTMLElement)=>!node.closest('.cm-editor')&&node.closest('[data-view-scroll]')===element;
  const restore=()=>{frame=0;for(const [key,position] of Object.entries(positions)){
   if(restored.has(key))continue;const node=element.querySelector<HTMLElement>(key);if(!node||!belongs(node))continue;
   node.scrollTop=position.top;node.scrollLeft=position.left;attempts.set(node,{top:node.scrollTop,left:node.scrollLeft});
   if(Math.abs(node.scrollTop-position.top)<1&&Math.abs(node.scrollLeft-position.left)<1)restored.add(key);
  }};
  const schedule=()=>{if(!frame)frame=requestAnimationFrame(restore);};
  const capture=(event:Event)=>{const node=event.target;if(!(node instanceof HTMLElement)||!belongs(node))return;const key=identity(node),attempt=attempts.get(node);
   // A partially rendered list can clamp programmatic restoration. Keep the
   // saved target until more rows arrive; a different user position wins.
   if(!restored.has(key)&&attempt?.top===node.scrollTop&&attempt.left===node.scrollLeft)return;
   positions[key]={top:node.scrollTop,left:node.scrollLeft};const keys=Object.keys(positions);if(keys.length>64)delete positions[keys[0]];context?.store.write(context.scope,'scroll',positions);restored.add(key);
  };
  element.addEventListener('scroll',capture,true);restore();const observer=new MutationObserver(schedule);observer.observe(element,{childList:true,subtree:true});
  return()=>{observer.disconnect();cancelAnimationFrame(frame);element.removeEventListener('scroll',capture,true);context?.store.write(context.scope,'scroll',positions);};
 },[context,positions]);
 return <div ref={root} data-view-scroll="" style={{display:'contents'}}>{children}</div>;
}

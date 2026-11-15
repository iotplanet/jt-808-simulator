import {translate as t} from './localization.ts';
import {useEffect,useRef,useState} from 'react';
import type {PointerEvent as ReactPointerEvent} from 'react';

interface ProjectItem {id:string;name:string}
interface Destination extends ProjectItem {edge:'before'|'after'}
interface Options {items:ProjectItem[];query:string;disabled:boolean;onMove:(source:string,target:string,edge:'before'|'after')=>void}

/** Pointer events also work in the native WebView, which can intercept HTML DnD. */
export function useProjectTreeDrag(options:Options){
 const rootRef=useRef<HTMLDivElement>(null),previewRef=useRef<HTMLDivElement>(null);
 const latest=useRef(options);latest.current=options;
 const cancelRef=useRef<(()=>void)|undefined>(undefined);
 const clickGuardRef=useRef<(()=>void)|undefined>(undefined);
 const [source,setSource]=useState<ProjectItem>(),[target,setTarget]=useState<Destination>();
 const identity=JSON.stringify([options.query,options.items.map(item=>item.id)]);
 useEffect(()=>()=>{cancelRef.current?.();clickGuardRef.current?.();},[]);
 useEffect(()=>{cancelRef.current?.();},[identity,options.disabled]);

 const start=(event:ReactPointerEvent<HTMLElement>,item:ProjectItem)=>{
  if(latest.current.disabled||event.button!==0||!event.isPrimary)return;
  // Leave a stationary click to HeroUI: it still opens the project overview.
  cancelRef.current?.();
  const handle=event.currentTarget,doc=handle.ownerDocument,view=doc.defaultView;
  if(!view)return;
  const pointerId=event.pointerId,origin={x:event.clientX,y:event.clientY},initial=identity;
  let point=origin,active=false,current:Destination|undefined,frame=0,finished=false;
  const showTarget=(next:Destination|undefined)=>{
   if(current?.id===next?.id&&current?.edge===next?.edge)return;
   current=next;setTarget(next);
  };
  const locate=()=>{
   const branch=doc.elementFromPoint(point.x,point.y)?.closest<HTMLElement>('[data-project-drop-id]');
   const id=branch?.dataset.projectDropId;
   const zone=rootRef.current?.contains(branch??null)?latest.current.items.find(item=>item.id===id):undefined;
   if(!branch||!zone||zone.id===item.id){showTarget(undefined);return;}
   const row=branch.querySelector('.project-tree-row')??branch,rect=row.getBoundingClientRect();
   const edge=point.y<rect.top+rect.height/2?'before':'after';
   const items=latest.current.items,sourceIndex=items.findIndex(entry=>entry.id===item.id),targetIndex=items.findIndex(entry=>entry.id===zone.id);
   if((edge==='before'&&sourceIndex===targetIndex-1)||(edge==='after'&&sourceIndex===targetIndex+1)){showTarget(undefined);return;}
   showTarget({...zone,edge});
  };
  const positionPreview=()=>{
   const preview=previewRef.current;if(!preview)return;
   const x=Math.max(8,Math.min(point.x+14,view.innerWidth-preview.offsetWidth-8)),y=Math.max(8,Math.min(point.y+14,view.innerHeight-preview.offsetHeight-8));
   preview.style.transform=`translate(${x}px,${y}px)`;
  };
  const tick=()=>{
   if(finished||!active)return;
   positionPreview();const list=rootRef.current;
   if(list){
    const rect=list.getBoundingClientRect(),edge=Math.min(36,rect.height/3);
    if(edge>0&&point.x>=rect.left-16&&point.x<=rect.right+16&&point.y>=rect.top-24&&point.y<=rect.bottom+24){
     const delta=point.y<rect.top+edge?-14*Math.min(1,(rect.top+edge-point.y)/edge):point.y>rect.bottom-edge?14*Math.min(1,(point.y-rect.bottom+edge)/edge):0;
     if(delta){const before=list.scrollTop;list.scrollTop+=delta;if(list.scrollTop!==before)locate();}
    }
   }
   frame=view.requestAnimationFrame(tick);
  };
  const cleanup=(released=false)=>{
   if(finished)return;finished=true;view.cancelAnimationFrame(frame);
   doc.removeEventListener('pointermove',move,true);doc.removeEventListener('pointerup',up,true);
   doc.removeEventListener('pointercancel',cancelPointer,true);doc.removeEventListener('lostpointercapture',cancelPointer,true);
   doc.removeEventListener('keydown',key,true);doc.removeEventListener('visibilitychange',visibility);view.removeEventListener('blur',cancel);
   if(handle.hasPointerCapture?.(pointerId))handle.releasePointerCapture(pointerId);
   if(active){
    // Escape may cancel while the pointer is still held. Suppress that gesture's
    // eventual release/click; a new pointerdown always starts a normal gesture.
    clickGuardRef.current?.();let timer=0;
    const removeGuard=()=>{view.clearTimeout(timer);doc.removeEventListener('click',suppress,true);doc.removeEventListener('pointerdown',removeGuard,true);doc.removeEventListener('pointerup',release,true);doc.removeEventListener('pointercancel',release,true);clickGuardRef.current=undefined;};
    const suppress=(event:MouseEvent)=>{if(rootRef.current?.contains(event.target as Node)){event.preventDefault();event.stopImmediatePropagation();}removeGuard();};
    const release=(event:PointerEvent)=>{if(event.pointerId!==pointerId)return;event.preventDefault();event.stopPropagation();timer=view.setTimeout(removeGuard,0);};
    clickGuardRef.current=removeGuard;doc.addEventListener('click',suppress,true);doc.addEventListener('pointerdown',removeGuard,true);doc.addEventListener('pointerup',release,true);doc.addEventListener('pointercancel',release,true);
    if(released)timer=view.setTimeout(removeGuard,0);
   }
   cancelRef.current=undefined;setSource(undefined);setTarget(undefined);
  };
  const cancel=()=>cleanup();
  const cancelPointer=(event:PointerEvent)=>{if(event.pointerId===pointerId)cleanup(event.type==='pointercancel');};
  const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();cancel();}};
  const visibility=()=>{if(doc.hidden)cancel();};
  const move=(event:PointerEvent)=>{
   if(event.pointerId!==pointerId)return;
   if((event.buttons&1)===0){cancel();return;}
   point={x:event.clientX,y:event.clientY};
   if(!active&&Math.hypot(point.x-origin.x,point.y-origin.y)<5)return;
   event.preventDefault();event.stopPropagation();
   if(!active){active=true;doc.getSelection()?.removeAllRanges();setSource(item);try{handle.setPointerCapture(pointerId);}catch{/* Document listeners remain active. */}frame=view.requestAnimationFrame(tick);}
   positionPreview();locate();
  };
  const up=(event:PointerEvent)=>{
   if(event.pointerId!==pointerId)return;
   if(active){event.preventDefault();event.stopPropagation();point={x:event.clientX,y:event.clientY};locate();}
   const destination=current;cleanup(true);
   if(!active||!destination||latest.current.disabled||initial!==JSON.stringify([latest.current.query,latest.current.items.map(item=>item.id)]))return;
   latest.current.onMove(item.id,destination.id,destination.edge);
  };
  cancelRef.current=cancel;
  doc.addEventListener('pointermove',move,{capture:true,passive:false});doc.addEventListener('pointerup',up,true);
  doc.addEventListener('pointercancel',cancelPointer,true);doc.addEventListener('lostpointercapture',cancelPointer,true);
  doc.addEventListener('keydown',key,true);doc.addEventListener('visibilitychange',visibility);view.addEventListener('blur',cancel);
 };
 return {rootRef,previewRef,source,target,start,hint:target?t(target.edge==='before'?'shell:dropBefore':'shell:dropAfter',{name:target.name}):t('shell:dragHint')};
}

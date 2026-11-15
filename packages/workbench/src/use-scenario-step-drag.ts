import {translate as t} from './localization.ts';
import {useEffect,useRef,useState} from 'react';
import type {PointerEvent as ReactPointerEvent} from 'react';
import type {JsonPath} from './scenario-visual-model';

interface DropZone {key:string;parent:JsonPath;index:number;label:string;row:boolean}
interface DropTarget extends DropZone {edge:'before'|'after'|'inside'}
interface DragSource {path:JsonPath;text:string;label:string}
interface Options {text:string;disabled:boolean;onMove:(path:JsonPath,parent:JsonPath,index:number)=>void;onError:(message:string)=>void}

/** Pointer capture avoids native HTML drag interception in embedded webviews. */
export function useScenarioStepDrag(options:Options){
 const rootRef=useRef<HTMLElement>(null),previewRef=useRef<HTMLDivElement>(null);
 const latest=useRef(options);latest.current=options;
 const zones=useRef(new Map<string,DropZone>());zones.current=new Map();
 const cancelRef=useRef<(()=>void)|undefined>(undefined);
 const [source,setSource]=useState<DragSource>(),[target,setTarget]=useState<DropTarget>();
 useEffect(()=>()=>cancelRef.current?.(),[]);
 useEffect(()=>{cancelRef.current?.();},[options.text,options.disabled]);

 const dropProps=(key:string,parent:JsonPath,index:number,label:string,row=false)=>{
  zones.current.set(key,{key,parent,index,label,row});
  return {'data-scenario-drop-key':key};
 };
 const start=(event:ReactPointerEvent<HTMLElement>,path:JsonPath,label:string)=>{
  if(latest.current.disabled||event.button!==0||!event.isPrimary)return;
  event.preventDefault();event.stopPropagation();cancelRef.current?.();
  const handle=event.currentTarget,doc=handle.ownerDocument,view=doc.defaultView;
  if(!view)return;
  const pointerId=event.pointerId,origin={x:event.clientX,y:event.clientY};
  const drag:DragSource={path,text:latest.current.text,label};
  let point=origin,active=false,current:DropTarget|undefined,frame=0,finished=false;
  const showTarget=(next:DropTarget|undefined)=>{
   if(current?.key===next?.key&&current?.edge===next?.edge)return;
   current=next;setTarget(next);
  };
  const locate=()=>{
   const element=doc.elementFromPoint(point.x,point.y)?.closest<HTMLElement>('[data-scenario-drop-key]');
   const zone=element&&rootRef.current?.contains(element)?zones.current.get(element.dataset.scenarioDropKey??''):undefined;
   if(!zone||!element){showTarget(undefined);return;}
   const rect=element.getBoundingClientRect();
   const edge=zone.row?(point.y<rect.top+rect.height/2?'before':'after'):'inside';
   const index=zone.index+(edge==='after'?1:0);
   // Never offer a self/descendant destination or an insertion that changes nothing.
   const descendant=zone.parent.length>=path.length&&path.every((part,i)=>zone.parent[i]===part);
   const sameParent=zone.parent.length===path.length-1&&zone.parent.every((part,i)=>path[i]===part);
   if(descendant||(sameParent&&(index===path.at(-1)||index===Number(path.at(-1))+1))){showTarget(undefined);return;}
   showTarget({...zone,index,edge});
  };
  const positionPreview=()=>{
   const preview=previewRef.current;if(!preview)return;
   const x=Math.max(8,Math.min(point.x+14,view.innerWidth-preview.offsetWidth-8));
   const y=Math.max(8,Math.min(point.y+14,view.innerHeight-preview.offsetHeight-8));
   preview.style.transform=`translate(${x}px,${y}px)`;
  };
  const tick=()=>{
   if(finished||!active)return;
   positionPreview();
   const list=rootRef.current?.querySelector<HTMLElement>('.scenario-step-list');
   if(list){
    const rect=list.getBoundingClientRect(),edge=Math.min(36,rect.height/3);
    if(edge>0&&point.x>=rect.left-16&&point.x<=rect.right+16&&point.y>=rect.top-24&&point.y<=rect.bottom+24){
     const delta=point.y<rect.top+edge?-14*Math.min(1,(rect.top+edge-point.y)/edge):point.y>rect.bottom-edge?14*Math.min(1,(point.y-rect.bottom+edge)/edge):0;
     if(delta){const before=list.scrollTop;list.scrollTop+=delta;if(list.scrollTop!==before)locate();}
    }
   }
   frame=view.requestAnimationFrame(tick);
  };
  const cleanup=()=>{
   if(finished)return;finished=true;view.cancelAnimationFrame(frame);
   doc.removeEventListener('pointermove',move,true);doc.removeEventListener('pointerup',up,true);
   doc.removeEventListener('pointercancel',cancelPointer,true);doc.removeEventListener('lostpointercapture',cancelPointer,true);
   doc.removeEventListener('keydown',key,true);doc.removeEventListener('visibilitychange',visibility);
   view.removeEventListener('blur',cancel);
   if(handle.hasPointerCapture?.(pointerId))handle.releasePointerCapture(pointerId);
   cancelRef.current=undefined;setSource(undefined);setTarget(undefined);
  };
  const cancel=()=>cleanup();
  const cancelPointer=(event:PointerEvent)=>{if(event.pointerId===pointerId)cancel();};
  const key=(event:KeyboardEvent)=>{if(event.key==='Escape'){event.preventDefault();event.stopPropagation();cancel();}};
  const visibility=()=>{if(doc.hidden)cancel();};
  const move=(event:PointerEvent)=>{
   if(event.pointerId!==pointerId)return;
   if((event.buttons&1)===0){cancel();return;}
   point={x:event.clientX,y:event.clientY};
   if(!active&&Math.hypot(point.x-origin.x,point.y-origin.y)<5)return;
   event.preventDefault();event.stopPropagation();
   if(!active){active=true;setSource(drag);frame=view.requestAnimationFrame(tick);}
   positionPreview();locate();
  };
  const up=(event:PointerEvent)=>{
   if(event.pointerId!==pointerId)return;
   event.preventDefault();event.stopPropagation();point={x:event.clientX,y:event.clientY};
   if(active)locate();const destination=current;cleanup();
   if(!active||!destination||latest.current.disabled)return;
   if(latest.current.text!==drag.text){latest.current.onError(t('scenarios:drag.changed'));return;}
   latest.current.onMove(path,destination.parent,destination.index);
  };
  cancelRef.current=cancel;
  doc.addEventListener('pointermove',move,{capture:true,passive:false});doc.addEventListener('pointerup',up,true);
  doc.addEventListener('pointercancel',cancelPointer,true);doc.addEventListener('lostpointercapture',cancelPointer,true);
  doc.addEventListener('keydown',key,true);doc.addEventListener('visibilitychange',visibility);view.addEventListener('blur',cancel);
  try{handle.setPointerCapture(pointerId);}catch{/* Document listeners still handle environments without pointer capture. */}
 };
 const hint=target?target.row?t(target.edge==='before'?'scenarios:drag.before':'scenarios:drag.after',{label:target.label}):t('scenarios:drag.inside',{label:target.label}):t('scenarios:drag.hint');
 return {rootRef,previewRef,source,target,hint,start,dropProps};
}

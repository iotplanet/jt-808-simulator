import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {useEffect,useRef} from 'react';
import type {PointerEvent} from 'react';

/** Shared document split: pointer, keyboard and reset all use the same bounds. */
export function EditorPaneResize({label,value,onChange,min=160,max=360,initial=210,orientation='vertical'}:{orientation?:'vertical'|'horizontal';label:string;value:number;onChange:(value:number)=>void;min?:number;max?:number;initial?:number}){
 useWorkbenchTranslation();
 const horizontal=orientation==='horizontal';
 const cleanup=useRef<(()=>void)|undefined>(undefined),root=useRef<HTMLDivElement>(null);
 useEffect(()=>()=>cleanup.current?.(),[]);
 const apply=(size:number)=>onChange(Math.round(Math.max(min,Math.min(max,(horizontal?(root.current?.parentElement?.clientHeight??800)-100:(root.current?.parentElement?.clientWidth??1000)-320),size))));
 const start=(event:PointerEvent<HTMLDivElement>)=>{
  if(event.button!==0)return;event.preventDefault();cleanup.current?.();const x=horizontal?event.clientY:event.clientX,pointer=event.pointerId;
  const move=(e:globalThis.PointerEvent)=>{if(e.pointerId===pointer)apply(value+(horizontal?x-e.clientY:e.clientX-x));};
  const stop=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',end);document.removeEventListener('pointercancel',end);window.removeEventListener('blur',stop);document.documentElement.classList.remove('editor-pane-resizing','editor-pane-resizing-rows');cleanup.current=undefined;};
  const end=(e:globalThis.PointerEvent)=>{if(e.pointerId===pointer)stop();};
  document.addEventListener('pointermove',move);document.addEventListener('pointerup',end);document.addEventListener('pointercancel',end);window.addEventListener('blur',stop);document.documentElement.classList.add('editor-pane-resizing');if(horizontal)document.documentElement.classList.add('editor-pane-resizing-rows');cleanup.current=stop;
 };
 return <div ref={root} className={`editor-pane-resize${horizontal?' editor-pane-resize-horizontal':''}`} role="separator" aria-label={label} aria-orientation={orientation} aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} tabIndex={0} title={t('shell:resizeHint')} onPointerDown={start} onDoubleClick={()=>apply(initial)} onKeyDown={event=>{const next=event.key==='Home'?min:event.key==='End'?max:event.key===(horizontal?'ArrowDown':'ArrowLeft')?value-(event.shiftKey?40:10):event.key===(horizontal?'ArrowUp':'ArrowRight')?value+(event.shiftKey?40:10):undefined;if(next!==undefined){event.preventDefault();apply(next);}}}/>;
}

import {useEffect,useRef} from 'react';
import type {PointerEvent} from 'react';

/** Shared document split: pointer, keyboard and reset all use the same bounds. */
export function EditorPaneResize({label,value,onChange,min=160,max=360,initial=210}:{label:string;value:number;onChange:(value:number)=>void;min?:number;max?:number;initial?:number}){
 const cleanup=useRef<(()=>void)|undefined>(undefined),root=useRef<HTMLDivElement>(null);
 useEffect(()=>()=>cleanup.current?.(),[]);
 const apply=(size:number)=>onChange(Math.round(Math.max(min,Math.min(max,(root.current?.parentElement?.clientWidth??1000)-320,size))));
 const start=(event:PointerEvent<HTMLDivElement>)=>{
  if(event.button!==0)return;event.preventDefault();cleanup.current?.();const x=event.clientX,pointer=event.pointerId;
  const move=(e:globalThis.PointerEvent)=>{if(e.pointerId===pointer)apply(value+e.clientX-x);};
  const stop=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',end);document.removeEventListener('pointercancel',end);window.removeEventListener('blur',stop);document.documentElement.classList.remove('editor-pane-resizing');cleanup.current=undefined;};
  const end=(e:globalThis.PointerEvent)=>{if(e.pointerId===pointer)stop();};
  document.addEventListener('pointermove',move);document.addEventListener('pointerup',end);document.addEventListener('pointercancel',end);window.addEventListener('blur',stop);document.documentElement.classList.add('editor-pane-resizing');cleanup.current=stop;
 };
 return <div ref={root} className="editor-pane-resize" role="separator" aria-label={label} aria-orientation="vertical" aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} tabIndex={0} title="拖动调整宽度；方向键微调；双击还原" onPointerDown={start} onDoubleClick={()=>apply(initial)} onKeyDown={event=>{const next=event.key==='Home'?min:event.key==='End'?max:event.key==='ArrowLeft'?value-(event.shiftKey?40:10):event.key==='ArrowRight'?value+(event.shiftKey?40:10):undefined;if(next!==undefined){event.preventDefault();apply(next);}}}/>;
}

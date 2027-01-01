import {copyText} from './copy-text';
import {memo,useId,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {CSSProperties,KeyboardEvent,ReactNode} from 'react';
import {ArrowDown,ArrowUp,Check,Copy,Search,X} from 'lucide-react';
import {Button,Input,Select,SelectOption} from './ui';
import {useViewState} from './view-state';
import {useWorkbenchTranslation} from './localization-react';
import {ascii,findBytes,gridSelection,inside,offsetHex,regions,selectionHex,type GridModel} from './hex-grid-model';
import type {ByteRange,TraceField} from './contracts';
import './hex-grid.css';

const rowHeight=28,overscan=4;
export type Cursor={anchor:number;head:number;exact:boolean;branch?:string;bit?:number};
type Props={
 model:GridModel;
 source?:boolean;
 branchRanges?:ByteRange[];
 selected?:TraceField;
 onSelect:(field:TraceField|undefined)=>void;
 cursor?:Cursor;
 setCursor:(cursor:Cursor|undefined)=>void;
 controls:ReactNode;
 sizes?:boolean;
};

export function HexGrid({model,selected,onSelect,cursor,setCursor,controls,source,branchRanges,sizes}:Props){
 const {t}=useWorkbenchTranslation();
 const {hex,size}=model;
 const grid=useRef<HTMLDivElement>(null),input=useRef<HTMLInputElement>(null);
 const id=useId();
 const [layout,setLayout]=useViewState('hex-layout','auto');
 const [showAscii,setAscii]=useViewState('hex-ascii',true);
 const [search,setSearch]=useViewState('hex-find',false),[query,setQuery]=useViewState('hex-query','');
 const [hover,setHover]=useState<number>();
 const [copied,setCopied]=useState<'ok'|'error'>();
 const [viewport,setViewport]=useState({width:0,height:0});
 const [first,setFirst]=useState(0);
 const dragging=useRef<number|undefined>(undefined);
 const fields=useMemo(()=>selected?model.ranges(selected):branchRanges??[],[selected,model,branchRanges]);
 const head=cursor?.head??fields[0]?.start??0;
 const ranges=useMemo(()=>gridSelection(cursor,fields),[cursor,fields]);
 const length=ranges.reduce((n,r)=>n+r.end-r.start,0);
 const startByte=ranges[0]?.start??0;
 const active=hover??(length?head:undefined);
 const columns=layout==='auto'?[32,16,8].find(n=>viewport.width>=84+n*(showAscii?32:22))??8:Number(layout);
 const rows=Math.ceil(size/columns);
 const start=Math.max(0,first-overscan);
 const end=Math.min(rows,first+Math.ceil(viewport.height/rowHeight)+overscan);
 const matches=useMemo(()=>findBytes(hex,query),[hex,query]);
 const hit=useMemo(()=>cursor?.exact&&length===query.replace(/\s/g,'').length/2?matches?.indexOf(head)??-1:-1,
  [matches,query,head,cursor?.exact,length]);
 const escaped=active!==undefined&&model.escapeAt(active);

 useLayoutEffect(()=>{
  const root=grid.current!;
  const observer=new ResizeObserver(()=>setViewport({width:root.clientWidth,height:root.clientHeight}));
  observer.observe(root);
  return()=>observer.disconnect();
 },[]);
 useLayoutEffect(()=>{
  const root=grid.current!,row=Math.floor(head/columns);
  const top=row*rowHeight,bottom=top+rowHeight*2;
  if(top<root.scrollTop)root.scrollTop=top;
  else if(bottom>root.scrollTop+root.clientHeight)root.scrollTop=bottom-root.clientHeight;
  setFirst(Math.floor(root.scrollTop/rowHeight));
  // Column headings are always mounted, even when the target row is virtual.
  const cell=root.querySelectorAll<HTMLElement>('.hex-columns .hex-column')[head%columns];
  if(cell&&root.clientWidth&&dragging.current===undefined){
   const left=cell.offsetLeft,right=left+cell.offsetWidth;
   if(left<root.scrollLeft+66)root.scrollLeft=left-66;
   else if(right>root.scrollLeft+root.clientWidth)root.scrollLeft=right-root.clientWidth;
  }
  setCopied(undefined);
 },[head,columns,viewport.width,viewport.height,selected,cursor,model]);
 function select(index:number,anchor?:number){
  if(index<0||index>=size)return;
  const field=anchor===undefined?model.fieldAt(index):undefined;
  setCursor({anchor:anchor??index,head:index,exact:!field});
  if(field!==selected)onSelect(field);
 }
 function find(direction:number){
  if(!matches?.length)return;
  let at:number|undefined;
  if(direction>0)at=matches.find(i=>hit<0?i>=head:i>head);
  else for(let i=matches.length-1;i>=0;i--)if(matches[i]<head){at=matches[i];break;}
  const index=at??matches[direction>0?0:matches.length-1];
  const last=index+query.replace(/\s/g,'').length/2-1;
  select(index,last);
  setHover(undefined);
 }
 function toggleSearch(){
  if(search){setQuery('');grid.current?.focus();}
  setSearch(!search);
 }
 async function copy(){
  if(!length)return;
  const text=selectionHex(hex,ranges);
  try{
   await copyText(text);
   setCopied('ok');
  }catch{setCopied('error');}
 }
 function navigate(event:KeyboardEvent){
  const mod=event.metaKey||event.ctrlKey;
  const row=head-head%columns;
  const moves:Record<string,number>={
   ArrowLeft:head-1,ArrowRight:head+1,ArrowUp:head-columns,ArrowDown:head+columns,
   Home:mod?0:row,End:mod?size-1:row+columns-1,
   PageUp:head-columns*Math.max(1,Math.floor(viewport.height/rowHeight)-1),
   PageDown:head+columns*Math.max(1,Math.floor(viewport.height/rowHeight)-1),
  };
  if(mod&&event.key.toLowerCase()==='c')void copy();
  else if(mod&&event.key.toLowerCase()==='f'){setSearch(true);input.current?.select();}
  else if(mod&&event.key.toLowerCase()==='a')select(0,size-1);
  else if(event.key==='Escape'){setCursor(undefined);onSelect(undefined);}
  else if(event.key in moves||event.key==='Enter'||event.key===' '){
   const next=Math.max(0,Math.min(size-1,moves[event.key]??head));
   select(next,event.shiftKey?cursor?.anchor??head:undefined);
  }else return;
  event.preventDefault();event.stopPropagation();setHover(undefined);
 }
 const cellIndex=(target:EventTarget|null)=>{
  const value=target instanceof HTMLElement?target.dataset.byte:undefined;
  return value===undefined?undefined:Number(value);
 };
 const current=head>=start*columns&&head<Math.min(size,end*columns);
 const styles={'--cols':columns,'--row':rowHeight+'px','--ascii-width':(showAscii?columns*10+16:0)+'px'} as CSSProperties;

 return <div className="codec-byte-inspector">
  <div className="codec-byte-toolbar">
   {controls}
   <div className="hex-actions">
    <Select className="hex-width" variant="secondary" aria-label={t('codec:grid.width')} value={layout} onValueChange={setLayout}>
     <SelectOption value="auto">{t('codec:grid.auto')}</SelectOption>
     {[8,16,32].map(n=><SelectOption key={n} value={n}>{n} B</SelectOption>)}
    </Select>
    <Button className="hex-ascii-toggle" variant={showAscii?'secondary':'ghost'} tone={showAscii?'accent':undefined} aria-pressed={showAscii} title={t('codec:grid.ascii')} onPress={()=>setAscii(!showAscii)}>ASCII</Button>
    <Button variant="ghost" isIconOnly aria-label={t('codec:grid.search')} title={t('codec:grid.search')} aria-pressed={search} onPress={toggleSearch}><Search size={15}/></Button>
    <Button variant="ghost" isIconOnly aria-label={t('codec:grid.copy')} title={t(copied==='ok'?'common:copied':'codec:grid.copy')} isDisabled={!length} onPress={()=>void copy()}>{copied==='ok'?<Check size={15}/>:<Copy size={15}/>}</Button>
   </div>
  </div>
  {search&&<div className="hex-search">
   <Input ref={input} autoFocus aria-label={t('codec:grid.query')} placeholder="7D 02" value={query} maxLength={256} onChange={e=>setQuery(e.target.value)}
    onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();find(e.shiftKey?-1:1);}else if(e.key==='Escape'){e.stopPropagation();toggleSearch();}}}/>
   <span role="status">{!matches?t('codec:grid.invalid'):query.trim()?(hit+1)+' / '+matches.length:''}</span>
   {[-1,1].map(d=><Button key={d} variant="ghost" isIconOnly aria-label={t(d<0?'codec:grid.previous':'codec:grid.next')} isDisabled={!matches?.length} onPress={()=>find(d)}>{d<0?<ArrowUp size={14}/>:<ArrowDown size={14}/>}</Button>)}
   <Button variant="ghost" isIconOnly aria-label={t('common:close')} onPress={toggleSearch}><X size={14}/></Button>
  </div>}
  <div ref={grid} className="hex-grid codec-hex-grid" role="grid" tabIndex={0} aria-readonly="true" aria-multiselectable="true"
   aria-label={t(source?'codec:rawHex':'codec:byteMap')} aria-rowcount={rows} aria-colcount={columns}
   aria-activedescendant={current?id+'-'+head:undefined} style={styles} onKeyDown={navigate}
   onScroll={e=>{setFirst(Math.floor(e.currentTarget.scrollTop/rowHeight));setHover(undefined);}}
   onPointerDown={e=>{
    const index=cellIndex(e.target);
    if(e.button!==0||index===undefined||e.pointerType==='touch')return;
    e.preventDefault();e.currentTarget.focus({preventScroll:true});e.currentTarget.setPointerCapture(e.pointerId);
    dragging.current=e.shiftKey?cursor?.anchor??head:index;
    select(index,e.shiftKey?dragging.current:undefined);
   }}
   onPointerMove={e=>{
    const target=dragging.current===undefined?e.target:document.elementFromPoint(e.clientX,e.clientY);
    const index=target instanceof Element&&e.currentTarget.contains(target)?cellIndex(target):undefined;
    setHover(index);
    if(index!==undefined&&dragging.current!==undefined&&index!==head)select(index,dragging.current);
   }}
   onLostPointerCapture={()=>{dragging.current=undefined;}}
   onPointerLeave={()=>setHover(undefined)}
   onClick={e=>{
    const index=cellIndex(e.target);
    if(index!==undefined&&(e.detail===0||'pointerType' in e.nativeEvent&&e.nativeEvent.pointerType==='touch'))select(index);
   }}>
   <div className="hex-line hex-columns" aria-hidden="true">
    <span className="hex-offset">{t('codec:offset')}</span>
    {Array.from({length:columns},(_,i)=><span className="hex-column" key={i} data-current={active!==undefined&&active%columns===i}>{offsetHex(i).slice(-2)}</span>)}
    {showAscii&&<span className="hex-text">ASCII</span>}
   </div>
   {!size&&<div className="hex-empty">{t(source?'codec:grid.emptySource':'codec:grid.empty')}</div>}
   <div style={{height:rows*rowHeight,paddingTop:start*rowHeight,boxSizing:'border-box'}} role="presentation">
    {Array.from({length:Math.max(0,end-start)},(_,i)=>{
     const row=i+start,base=row*columns;
     return <HexRow key={row} {...{model,id,columns,row,ranges,showAscii,source}}
      active={active!==undefined&&active>=base&&active<base+columns?active:undefined}
      caret={cursor&&head>=base&&head<base+columns?head:undefined}/>;
    })}
   </div>
  </div>
  <div className="hex-status">
   {sizes?<div className="data-sizes">
    {t('codec:data.width')}
    {[1,2,4,8].map(n=><Button key={n} aria-pressed={length===n} variant={length===n?'secondary':'ghost'}
     isDisabled={startByte+n>size} onPress={()=>select(startByte,startByte+n-1)}>{n} B</Button>)}
   </div>:!source&&<div className="hex-legend">{regions.map(region=><span key={region} data-region={region}>{t('codec:grid.'+region)}</span>)}</div>}
   <div className="hex-readout" role="status">
    {copied==='error'?t('editors:copyFailed'):<>
     {escaped&&<span data-region="escape">{escaped}</span>}
     {active!==undefined&&<span>0x{offsetHex(active)}</span>}
     <span>{length>0&&<b>{length} / </b>}{size} B</span>
    </>}
   </div>
  </div>
 </div>;
}

// Pointer movement only invalidates the two rows touched by the highlight.
const HexRow=memo(function HexRow({model,id,columns,row,ranges,active,caret,showAscii,source}:{
 model:GridModel;id:string;columns:number;row:number;ranges:ByteRange[];active?:number;caret?:number;showAscii:boolean;source?:boolean;
}){
 const {t}=useWorkbenchTranslation();
 const base=row*columns,size=model.size,hex=model.hex;
 const cells=Array.from({length:Math.min(columns,size-base)},(_,col)=>{
  const index=base+col,byte=hex.slice(index*2,index*2+2),region=model.region(index);
  const highlight=inside(ranges,index);
  const props={'data-byte':index,'data-region':region,'data-current':index===active,
   title:'0x'+offsetHex(index)+(source?'':' · '+t('codec:grid.'+region))+(model.escapeAt(index)?' · '+model.escapeAt(index):''),
   className:(highlight?' highlight':'')+(caret===index?' caret':'')};
  return {index,byte,props,highlight};
 });
 return <div className="hex-line hex-data" role="row" aria-rowindex={row+1} data-current={active!==undefined&&Math.floor(active/columns)===row}>
  <span className="hex-offset" aria-hidden="true">{offsetHex(base)}</span>
  {cells.map(({index,props,highlight,byte})=><span {...props} key={index} id={id+'-'+index} role="gridcell" aria-colindex={index-base+1} aria-selected={highlight} aria-label={t('codec:byteLabel',{index,byte})} className={'hex-byte'+props.className}>{byte}</span>)}
  {showAscii&&<span className="hex-text" aria-hidden="true">{cells.map(({index,props,byte})=><span {...props} key={index} className={'hex-char'+props.className}>{ascii(byte)}</span>)}</span>}
 </div>;
});

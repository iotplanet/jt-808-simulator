import {useId,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {KeyboardEvent,ReactNode} from 'react';
import {Binary,Box,Braces,Check,ChevronDown,ChevronRight,ChevronsDownUp,ChevronsUpDown,Copy,Hash,Layers,ScanSearch,Search,ShieldCheck,X} from 'lucide-react';
import {Button,Input} from './ui';
import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {useViewState} from './view-state';
import {displayValue,visibleFields,type Expansion,type FieldNode,type FieldTreeModel} from './field-tree-model';
import {offsetHex} from './hex-grid-model';
import {copyText} from './copy-text';
import './field-tree.css';

const rowHeight=29;
function label(node:FieldNode){
 const list=node.key.match(/^(.+)\[(\d+)\]$/);
 const key=list?list[1]+'Item':node.key;
 return t('codec:tree.'+key,{defaultValue:node.key,index:list?Number(list[2])+1:undefined});
}
function summary(node:FieldNode,title:string){
 if(node.key==='body')return title;
 if(node.key==='header')return '';
 if(node.key==='versionFlag'||node.key==='reserved')return t(node.field?.value?'codec:tree.set':'codec:tree.unset');
 if(node.key==='encryption'&&node.field?.value===0)return t('codec:tree.plain');
 if(node.key==='fragment')return node.field?.rawHex??'';
 if(node.field)return displayValue(node);
 const id=node.children.find(child=>child.key==='id');
 if(id)return displayValue(id);
 if(node.key==='packet')return node.children.map(child=>displayValue(child)).reverse().join(' / ');
 return node.children.length?'× '+node.children.length:'';
}
type Props={
 tree:FieldTreeModel;
 active?:FieldNode;
 byteSelection?:object;
 title:string;
 onPick:(node:FieldNode)=>void;
 children?:ReactNode;
 onPanel:(panel:'fields'|'data')=>void;
};

export function FieldTree({tree,active,byteSelection,title,onPick,children,onPanel}:Props){
 const {t,language}=useWorkbenchTranslation();
 const id=useId(),root=useRef<HTMLDivElement>(null),search=useRef<HTMLInputElement>(null);
 const [query,setQuery]=useViewState('field-query','');
 const [expansion,setExpansion]=useViewState<Expansion>('field-branches',{branches:{}});
 const [focus,setFocus]=useViewState<string>('field-focus');
 const previous=useRef({active,byteSelection});
 const [first,setFirst]=useState(0),[height,setHeight]=useState(0);
 const [feedback,setFeedback]=useState<'copied'|'failed'>();
 const nameFor=useMemo(()=>{
  const cache=new Map<string,string>();
  return (node:FieldNode)=>{
   if(!cache.has(node.key))cache.set(node.key,label(node));
   return cache.get(node.key)!;
  };
 },[language,tree]);
 const rows=useMemo(()=>visibleFields(tree,expansion,query,nameFor),[tree,expansion,query,nameFor]);
 const position=useMemo(()=>focus?rows.findIndex(row=>row.node.id===focus):-1,[rows,focus]);
 const focused=Math.max(0,position);
 const start=Math.max(0,first-5),end=Math.min(rows.length,first+Math.ceil(height/rowHeight)+6);
 const filtering=!!query.trim();
 const collapsed=!rows.some(row=>row.expanded);
 function reveal(index:number){
  const element=root.current!;
  const top=index*rowHeight,bottom=top+rowHeight;
  if(top<element.scrollTop)element.scrollTop=top;
  else if(bottom>element.scrollTop+element.clientHeight)element.scrollTop=bottom-element.clientHeight;
  setFirst(Math.floor(element.scrollTop/rowHeight));
 }
 useLayoutEffect(()=>{
  const element=root.current!;
  const observer=new ResizeObserver(()=>setHeight(element.clientHeight));
  observer.observe(element);
  return()=>observer.disconnect();
 },[]);
 function showParents(node:FieldNode){
  const branches={...expansion.branches};
  for(let parent=node.parent;parent;parent=parent.parent)branches[parent.id]=true;
  setExpansion({...expansion,branches});
 }
 // Restoring a tab must not reopen a deliberately collapsed ancestor. A new
 // grid cursor, even on the same field, explicitly requests a fresh reveal.
 useLayoutEffect(()=>{
  const prior=previous.current;
  previous.current={active,byteSelection};
  if(prior.active===active&&prior.byteSelection===byteSelection)return;
  setFeedback(undefined);
  if(!active)return;
  setFocus(active.id);
  const index=rows.findIndex(row=>row.node===active);
  if(index>=0){reveal(index);return;}
  if(filtering)setQuery('');
  showParents(active);
 },[active,byteSelection]);
 useLayoutEffect(()=>{
  if(position>=0)reveal(position);
 },[position,focus,height]);
 function toggle(node:FieldNode,open:boolean){
  if(filtering)return;
  setFocus(node.id);
  setExpansion({...expansion,branches:{...expansion.branches,[node.id]:open}});
 }
 function pick(index:number){
  const {node,expanded}=rows[index];
  if(node.children.length&&!filtering&&(!expanded||active===node))toggle(node,!expanded);
  setFocus(node.id);
  onPick(node);
 }
 function filter(value:string){
  setQuery(value);
  if(!value.trim()&&active){setFocus(active.id);showParents(active);}
  else {setFocus(undefined);root.current?.scrollTo(0,0);setFirst(0);}
 }
 async function copy(node=active){
  if(!node)return;
  try{await copyText(node.field?.path??node.path);setFeedback('copied');}
  catch{setFeedback('failed');}
 }
 function navigate(event:KeyboardEvent){
  const row=rows[focused];
  if(!row)return;
  const {node,expanded}=row;
  const mod=event.metaKey||event.ctrlKey;
  let index=focused;
  switch(event.key){
   case 'ArrowDown':index++;break;
   case 'ArrowUp':index--;break;
   case 'Home':index=0;break;
   case 'End':index=rows.length-1;break;
   case 'ArrowRight':
    if(expanded)index++;else if(node.children.length)toggle(node,true);
    break;
   case 'ArrowLeft':
    if(expanded&&!filtering)toggle(node,false);
    else if(node.parent)index=rows.findIndex(r=>r.node===node.parent);
    break;
   case 'Enter':case ' ':pick(index);break;
   case 'c':if(!mod)return;void copy(node);break;
   case 'f':if(!mod)return;search.current?.focus();break;
   default:return;
  }
  event.preventDefault();event.stopPropagation();
  index=Math.min(rows.length-1,Math.max(0,index));
  setFocus(rows[index].node.id);reveal(index);
 }
 return <section className="codec-field-inspector">
  <header>
   <div className="field-panels">
    <Button variant={children?'ghost':'secondary'} aria-pressed={!children} onPress={()=>onPanel('fields')}><Layers size={13}/>{t('codec:fieldMap')}</Button>
    <Button variant={children?'secondary':'ghost'} aria-pressed={!!children} onPress={()=>onPanel('data')}><ScanSearch size={13}/>{t('codec:data.title')}</Button>
   </div>
   {!children&&<>
   <div className="field-search">
    <Search size={13}/>
    <Input ref={search} aria-label={t('codec:tree.search')} placeholder={t('codec:tree.search')} value={query} maxLength={128}
     onChange={e=>filter(e.target.value)} onKeyDown={e=>{
      if(e.key==='Escape'){e.stopPropagation();filter('');}
      if(e.key==='Enter'){e.preventDefault();root.current?.focus();const match=rows.findIndex(r=>r.match);if(match>=0)pick(match);}
     }}/>
    {query&&<Button isIconOnly variant="ghost" aria-label={t('codec:tree.clear')} onPress={()=>filter('')}><X size={13}/></Button>}
   </div>
   <Button variant="ghost" isIconOnly isDisabled={filtering} aria-label={t(collapsed?'codec:tree.expand':'codec:tree.collapse')} title={t(collapsed?'codec:tree.expand':'codec:tree.collapse')}
    onPress={()=>{setFocus(undefined);setExpansion({all:collapsed,branches:{}});root.current?.scrollTo(0,0);}}>
    {collapsed?<ChevronsUpDown size={15}/>:<ChevronsDownUp size={15}/>}
   </Button>
   <Button variant="ghost" isIconOnly isDisabled={!active} aria-label={t('codec:tree.copy')} title={t(feedback==='copied'?'common:copied':'codec:tree.copy')} onPress={()=>void copy()}>
    {feedback==='copied'?<Check size={14}/>:<Copy size={14}/>}
   </Button>
   </>}
  </header>
  {children}
  {!children&&feedback==='failed'&&<span role="status">{t('editors:copyFailed')}</span>}
  <div className="field-head" aria-hidden="true" hidden={!!children}>
   <span>{t('codec:tree.name')}</span><span>{t('codec:tree.decoded')}</span>
   <span className="field-offset">{t('codec:offset')}</span><span className="field-size">{t('codec:tree.length')}</span>
  </div>
  <div className="field-list" hidden={!!children} ref={root} role="tree" aria-label={t('codec:fieldMap')} tabIndex={0}
   aria-activedescendant={focused>=start&&focused<end?id+'-'+focused:undefined}
   onKeyDown={navigate} onScroll={e=>setFirst(Math.floor(e.currentTarget.scrollTop/rowHeight))}>
   {!rows.length&&<div className="field-empty" role="status">{t('codec:tree.empty')}</div>}
   <div role="presentation" style={{height:rows.length*rowHeight,paddingTop:start*rowHeight,boxSizing:'border-box'}}>
    {rows.slice(start,end).map(({node,depth,expanded},i)=>{
     const index=start+i,branch=!!node.children.length;
     const Icon=node.region==='checksum'?ShieldCheck:node.key==='header'?Layers:node.key==='body'?Box:
      ['properties','alarm','status'].includes(node.key)?Binary:branch?Braces:Hash;
     const value=summary(node,title),name=nameFor(node);
     const bytes=node.ranges.reduce((sum,r)=>sum+r.end-r.start,0);
     const offset=node.ranges[0]?.start;
     const path=node.field?.path??node.path;
     const raw=node.field&&JSON.stringify(node.field.value);
     const detail=[path,value,raw!==value&&raw,
      !bytes&&node.frame!==undefined&&t('codec:frameNumber',{index:node.frame+1}),...node.ranges.map(r=>'[0x'+offsetHex(r.start)+', 0x'+offsetHex(r.end)+')')].filter(Boolean).join('\n');
     return <div role="treeitem" key={node.id} id={id+'-'+index} aria-level={depth+1} aria-expanded={branch?expanded:undefined}
      aria-selected={active===node} data-field={path} title={detail} data-region={node.region} data-focus={index===focused} data-root={!depth}
      className={'field-row'+(active===node?' active':'')} style={{height:rowHeight,paddingInlineStart:4+depth*15}}
      onClick={e=>{
       root.current?.focus({preventScroll:true});
       if(!filtering&&(e.target as Element).closest('.field-toggle'))toggle(node,!expanded);
       else pick(index);
      }}>
      {branch?<span className="field-toggle" aria-hidden="true">{expanded?<ChevronDown size={13}/>:<ChevronRight size={13}/>}</span>:<span className="field-indent"/>}
      <Icon size={depth&&!branch?11:14} aria-hidden="true"/>
      <span className="field-name">{name}</span>
      <code className="field-path">{node.key}</code>
      <code className="field-value">{value}</code>
      <code className="field-offset">{offset!==undefined?'0x'+offsetHex(offset):node.frame!==undefined?'#'+(node.frame+1):'—'}</code>
      <code className="field-size">{bytes?bytes+' B':'—'}</code>
     </div>;
    })}
   </div>
  </div>
 </section>;
}

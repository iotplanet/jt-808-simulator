import {useEffect,useRef,useState} from 'react';
import {Modal} from '@heroui/react/modal';
import {Button,Input,Label} from './ui';
import {InlineAlert} from './inline-alert';
import {translate as t} from './localization';
import {hostError} from './contracts';

import type {LabEntry,LabNode,LabOp,LabSource,ProjectAdapter} from './project-contracts';
import {LabDocument,dirty,maxLabBytes,maxLabTabs} from './lab-documents';
import {planChecks,type LabTarget} from './lab-packets';
import type {ViewStateStore} from './view-state-store';

interface Prompt {
 title:string;initial?:string;description?:string;danger?:boolean;
 submit:(name:string)=>Promise<void>;discard?:()=>void;confirm?:string;
}

export type Lab=ReturnType<typeof useProtocolLab>;

export function useProtocolLab(adapter:ProjectAdapter,store:ViewStateStore,activate:()=>void,leave:()=>void,onError:(error:unknown)=>void){
 const docs=useRef<LabDocument[]>([]).current;
 const seq=useRef(0),loading=useRef(0);
 const folder=useRef<string|null>(null);
 const cancelOpen=()=>{loading.current++;};
 const [current,setCurrent]=useState('');
 const [,render]=useState(0),[epoch,refresh]=useState(0);
 const [prompt,setPrompt]=useState<Prompt>();
 const [problem,setProblem]=useState('');
 const [busy,setBusy]=useState(false);
 const doc=docs.find(d=>d.key===current);
 const update=()=>render(i=>i+1);
 const changed=()=>refresh(i=>i+1);
 const library=(op:LabOp)=>adapter.call('labLibrary',op);
 function failure(e:unknown){
  const detail=hostError(e).detail;
  if(detail.category==='authentication')onError(e);
  if(detail.code==='lab.missing')return t('lab:missing',detail.messageParams);
  if(detail.code==='lab.ambiguous')return t('lab:ambiguous');
  if(detail.code==='lab.notPacket')return t('lab:notPacket');
  if(detail.code==='file.uploadLimit')return t('lab:upload');
  if(detail.path==='query'||detail.path==='name')return t('lab:labelLimit');
  if(detail.path==='parent')return t('lab:invalidFolder');
  if(detail.category==='capacity')return t('lab:capacity');
  if(detail.category==='conflict'||detail.category==='notFound')return t('lab:conflict');
  return [t('diagnostics:categories.'+detail.category),detail.path].filter(Boolean).join(' · ');
 }
 function warn(message:string){setProblem(message);}
 function ask(p:Prompt){setProblem('');setPrompt(p);}
 function select(d:LabDocument){loading.current++;setCurrent(d.key);activate();}
 function create(source:LabSource,label?:string,entry?:LabNode,modified=false){
  if(docs.length>=maxLabTabs){warn(t('lab:tabsFull'));return;}
  if(new TextEncoder().encode(source.text).length>maxLabBytes){warn(t('lab:tooLarge'));return;}
  const n=++seq.current;
  const next=new LabDocument(store,'lab:'+n,label||t('lab:untitled',{n})+'.'+source.format,source,entry,modified);
  docs.push(next);select(next);
  return next;
 }
 async function check(d:LabDocument,line?:number){
  if(d.checking||!d.active)return;
  const plan=planChecks(d.source,line);
  if(typeof plan==='string'){d.report=undefined;d.checkError=t('lab:'+plan);update();return;}
  const pending=d.check(plan,line!==undefined,rows=>adapter.call('labCheck',{rows}),failure);
  update();
  await pending;
  if(d.active)update();
 }
 async function inspect(d:LabDocument,target?:LabTarget){
  const pending=d.inspect((source,run)=>adapter.call('labInspect',run.lines?
   {...source,physical:run.group===undefined,group:run.group}:source),(error,run)=>{
   const row=hostError(error).detail.messageParams?.row;
   const line=run.lines?.[row===undefined?run.group??0:Number(row)];
   return (line?t('lab:line',{line})+' · ':'')+failure(error);
  },async(source,error)=>{
   const {category,path}=hostError(error).detail;
   if(!['invalidEscape','invalidChecksum','invalidLength','incompleteFrame','versionConflict','invalidField','unsupportedMessage','invalidEncoding'].includes(category)
    ||path?.startsWith('hex')||source.text.replace(/\s/g,'').length>8192)return null;
   try{return await adapter.call('labDiagnose',source);}
   catch(e){
    // Supplemental diagnostics must not displace the strict decoder error.
    if(hostError(e).detail.category==='authentication')onError(e);
    return null;
   }
  },target);
  update();
  await pending;
  if(d.active)update();
 }
 function analyze(source:LabSource,name:string){
  const next=create(source,name,undefined,true);
  if(next)void inspect(next);
 }
 async function open(node:LabNode,replace?:LabDocument){
  const existing=docs.find(d=>d.entry?.id===node.id);
  if(existing&&!replace){
   select(existing);
   try{await library({action:'visit',id:node.id});changed();}
   catch(e){if(existing.active){existing.libraryError=failure(e);update();}}
   return;
  }
  if(!replace&&docs.length>=maxLabTabs){warn(t('lab:tabsFull'));return;}
  const token=++loading.current;
  try{
   const entry=await library({action:'get',id:node.id}) as LabEntry;
   if(token!==loading.current)return;
   const {text,...meta}=entry;
   const source={text,version:entry.version,format:entry.format};
   if(replace){
    if(!replace.active)return;
    const i=docs.indexOf(replace);
    replace.close();
    const next=new LabDocument(store,'lab:'+(++seq.current),meta.name,source,meta);
    docs[i]=next;select(next);
   }else create(source,meta.name,meta);
   changed();
  }catch(e){if(token===loading.current)warn(failure(e));}
 }
 async function persist(d:LabDocument,name?:string,parent?:string|null){
  if(!d.active||d.saving)return;
  const snapshot=d.source;
  const request:LabOp=name?{action:'create',name,parent:parent===undefined?folder.current:parent,source:snapshot}:
    {action:'save',id:d.entry!.id,revision:d.entry!.revision,source:snapshot};
  d.saving=true;update();
  try{
   const entry=await library(request) as LabNode;
   if(d.active){d.saved(entry,snapshot);d.libraryError=undefined;changed();}
  }finally{d.saving=false;update();}
 }
 function save(d:LabDocument,as=false,parent?:string|null){
  if(d.saving)return;
  if(as||!d.entry){
   ask({title:t('lab:saveAs'),initial:d.name,submit:name=>persist(d,name,parent)});
  }else void persist(d).catch(e=>{if(d.active){d.libraryError=failure(e);update();}});
 }
 function remove(d:LabDocument){
  const index=docs.indexOf(d);
  if(index<0)return;
  docs.splice(index,1);d.close();
  if(current===d.key){
   const adjacent=docs[Math.min(index,docs.length-1)];
   if(adjacent)setCurrent(adjacent.key);else{setCurrent('');leave();}
  }
  update();
 }
 function guard(d:LabDocument,proceed:()=>void){
  if(d.saving){warn(t('lab:saving'));return;}
  if(!dirty(d)){proceed();return;}
  ask({title:t('lab:unsaved',{name:d.name}),description:t('lab:unsavedHint'),initial:d.entry?undefined:d.name,
   discard:proceed,confirm:t('common:save'),submit:async name=>{
    await persist(d,d.entry?undefined:name);
    if(!dirty(d))proceed();
   }});
 }
 function exit(proceed:()=>void){
  const pending=docs.filter(d=>dirty(d)||d.saving);
  const next=()=>{const d=pending.shift();if(d)guard(d,next);else proceed();};
  next();
 }
 function close(d:LabDocument){guard(d,()=>remove(d));}
 function reload(d:LabDocument){
  if(d.entry)ask({title:t('lab:reload'),description:t('lab:reloadHint'),danger:true,submit:()=>open(d.entry!,d)});
 }
 async function mutate(op:LabOp){
  const n=await library(op) as LabNode|null;
  if(op.action==='delete'){
   const d=docs.find(d=>d.entry?.id===op.id);
   if(d){if(dirty(d)){d.entry=undefined;d.baseline=undefined;d.libraryError=t('lab:conflict');}else remove(d);}
  }
  if(n&&(op.action==='rename'||op.action==='move')){
   const d=docs.find(d=>d.entry?.id===n.id);
   // A stale editor must not inherit a newer content revision from a list refresh.
   if(d?.entry?.revision===op.revision){d.entry=n;d.name=n.name;}
  }
  changed();
 }
 useEffect(()=>{
  const before=(e:BeforeUnloadEvent)=>{if(docs.some(dirty)){e.preventDefault();e.returnValue=true;}};
  window.addEventListener('beforeunload',before);
  return()=>{loading.current++;window.removeEventListener('beforeunload',before);for(const d of docs)d.close();docs.length=0;};
 },[docs]);
 const dismiss=()=>{if(!busy){setPrompt(undefined);setProblem('');}};
 const dialog=(prompt||problem)?<Modal.Backdrop isOpen onOpenChange={open=>{if(!open)dismiss();}} className="project-modal-backdrop"><Modal.Container>
  <Modal.Dialog className="project-dialog" aria-label={prompt?.title??t('lab:title')}>
   <form key={prompt?.title} onSubmit={async e=>{
    e.preventDefault();if(!prompt||busy)return;
    const name=String(new FormData(e.currentTarget).get('name')??'').trim();
    if(prompt.initial!==undefined&&!name){warn(t('lab:nameRequired'));return;}
    setBusy(true);setProblem('');
    try{await prompt.submit(name);setPrompt(prev=>prev===prompt?undefined:prev);}
    catch(error){warn(failure(error));}finally{setBusy(false);}
   }}>
    <h2>{prompt?.title??t('lab:title')}</h2>
    {prompt?.description&&<p>{prompt.description}</p>}
    {prompt?.initial!==undefined&&<Label>{t('lab:name')}<Input autoFocus name="name" required defaultValue={prompt.initial}/></Label>}
    {problem&&<InlineAlert status="warning" title={problem}/>}
    <div className="project-toolbar">
     <Button isDisabled={busy} onPress={dismiss}>{t(prompt?'common:cancel':'common:close')}</Button>
     {prompt?.discard&&<Button isDisabled={busy} tone="danger" onPress={()=>{dismiss();prompt.discard!();}}>{t('lab:discard')}</Button>}
     {prompt&&<Button isDisabled={busy} type="submit" variant={prompt.danger?'danger':'primary'}>{prompt.confirm??t('common:confirm')}</Button>}
    </div>
   </form>
  </Modal.Dialog>
 </Modal.Container></Modal.Backdrop>:null;
 return {folder,cancelOpen,docs,doc,dialog,create,analyze,inspect,check,open,close,select,save,exit,mutate,library,epoch,update,ask,warn,failure,reload,changed,adapter};
}

import {useEffect,useState} from 'react';
import {Modal} from '@heroui/react/modal';
import {Download,ExternalLink,Search} from 'lucide-react';
import metadata from '../package.json' with {type:'json'};
import {Button,Input,Link} from './ui';
import {useWorkbenchTranslation} from './localization-react';
import type {DesktopWorkspace} from './project-contracts';
import {WorkspaceInfo} from './workspace-status';
import {licenseFile,parseLicenses} from './license-document';

type Document={text:string;sections:ReturnType<typeof parseLicenses>};
export function AboutDialog({close,save,openRepository,workspace}:{workspace?:DesktopWorkspace;close:()=>void;save:(content:string)=>Promise<void>;openRepository?:()=>Promise<void>}){
 const {t}=useWorkbenchTranslation();
 const [document,setDocument]=useState<Document>();
 const [failed,setFailed]=useState(false);
 const [attempt,setAttempt]=useState(0);
 const [search,setSearch]=useState('');
 const [selection,setSelection]=useState('');
 const [saving,setSaving]=useState(false);
 const [saveFailed,setSaveFailed]=useState(false);
 const [showAddress,setShowAddress]=useState(false);
 const [showDelimiter,setShowDelimiter]=useState(false);
 const revealDelimiter=()=>setShowDelimiter(true);
 useEffect(()=>{
  if(!showDelimiter)return;
  const timer=window.setTimeout(()=>setShowDelimiter(false),2400);
  return ()=>window.clearTimeout(timer);
 },[showDelimiter]);
 useEffect(()=>{
  const controller=new AbortController();
  setFailed(false);
  void fetch('/'+licenseFile,{signal:controller.signal,cache:'no-cache'}).then(async response=>{
   if(!response.ok)throw Error(String(response.status));
   const text=await response.text();
   if(!controller.signal.aborted)setDocument({text,sections:parseLicenses(text)});
  }).catch(()=>{if(!controller.signal.aborted)setFailed(true);});
  return ()=>controller.abort();
 },[attempt]);
 const query=search.trim().toLowerCase();
 const rows=document?.sections.filter(row=>row.title.toLowerCase().includes(query))??[];
 const active=rows.find(row=>row.title===selection)??rows[0];
 async function download(){
  if(!document||saving)return;
  setSaving(true);setSaveFailed(false);
  try{await save(document.text);}catch{setSaveFailed(true);}finally{setSaving(false);}
 }
 return <Modal.Backdrop isOpen onOpenChange={open=>{if(!open)close();}} className="project-modal-backdrop">
  <Modal.Container size="lg" className="license-container"><Modal.Dialog aria-label={t('auth:about')} className="license-dialog">
   <Modal.Header className="about-brand flex-row items-center gap-3" data-reveal={showDelimiter}>
    <Button isIconOnly variant="ghost" className="about-logo" aria-label={t('auth:revealDelimiter')}
     onHoverStart={revealDelimiter} onPress={revealDelimiter}>
     <img src="/app.svg" width="42" height="42" alt=""/>
     <img className="about-delimiter" src="/app-7e.svg" width="42" height="42" alt=""/>
    </Button>
    <div className="min-w-0"><Modal.Heading className="about-brand-title">
     <span>JT808 Simulator</span>
     <span className="about-delimiter" aria-hidden="true">{t('auth:frameDelimiter')}</span>
    </Modal.Heading>
     <div className="text-xs text-muted">{t('auth:version')} {metadata.version} · Apache-2.0 ·{' '}
      <Link className="inline-flex items-center gap-1 text-xs text-accent-soft-foreground" aria-label="IoTPlanet · GitHub" {...(openRepository
       ?{onPress:()=>void openRepository().then(()=>setShowAddress(false),()=>setShowAddress(true))}
       :{href:metadata.homepage,target:'_blank',rel:'noopener noreferrer'})}>
       IoTPlanet <ExternalLink size={12} aria-hidden="true"/>
      </Link>
     </div>
     {showAddress&&<div role="alert" className="mt-1 text-xs">
      <div className="text-danger">{t('auth:repositoryOpenFailed')}</div>
      <div className="select-text break-all">{metadata.homepage}</div>
     </div>}
    </div>
   </Modal.Header>
   {workspace&&<WorkspaceInfo workspace={workspace}/>}
   {failed?<div role="alert">{t('auth:licensesFailed')} <Button onPress={()=>setAttempt(n=>n+1)}>{t('common:refresh')}</Button></div>
   :!document?<p role="status">{t('common:loading')}</p>:<>
    <div className="wb-search-input"><Search size={14} aria-hidden="true"/>
     <Input variant="secondary" aria-label={t('auth:licenseSearch')} placeholder={t('auth:licenseSearch')} value={search}
      onChange={event=>{setSearch(event.target.value);setSelection('');}}/>
    </div>
    <div className="license-browser">
     <nav aria-label={t('auth:licenses')} key={query}>
      {rows.map(row=><Button key={row.title} variant={active===row?'secondary':'ghost'} aria-pressed={active===row}
       onPress={()=>setSelection(row.title)}>
       <span>{row.name}<small>{row.kind} {row.version==='-'?'':row.version}{row.name!==row.license&&' · '+row.license}</small></span>
      </Button>)}
      {!active&&<p role="status">{t('common:noRecords')}</p>}
     </nav>
     {active&&<article key={active.title} tabIndex={0} aria-label={active.name}>
      <strong>{active.name}</strong><div className="text-xs text-muted">{active.license}</div>
      <pre>{active.body}</pre>
     </article>}
    </div>
   </>}
   <Modal.Footer className="flex-wrap">
    {saveFailed&&<span role="alert" className="text-danger">{t('auth:licenseSaveFailed')}</span>}
    <Button variant="secondary" isDisabled={!document||saving} onPress={()=>void download()}><Download size={15}/>{t('auth:licenseSave')}</Button>
    <Button variant="primary" onPress={close}>{t('common:close')}</Button>
   </Modal.Footer>
  </Modal.Dialog></Modal.Container>
 </Modal.Backdrop>;
}

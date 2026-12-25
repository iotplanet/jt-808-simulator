import {useEffect,useState} from 'react';
import {Modal} from '@heroui/react/modal';
import {Download,Search} from 'lucide-react';
import metadata from '../package.json' with {type:'json'};
import {Button,Input} from './ui';
import {useWorkbenchTranslation} from './localization-react';
import {licenseFile,parseLicenses} from './license-document';

type Document={text:string;sections:ReturnType<typeof parseLicenses>};
export function AboutDialog({close,save}:{close:()=>void;save:(name:string,content:string)=>Promise<void>}){
 const {t}=useWorkbenchTranslation();
 const [document,setDocument]=useState<Document>();
 const [failed,setFailed]=useState(false);
 const [attempt,setAttempt]=useState(0);
 const [search,setSearch]=useState('');
 const [selection,setSelection]=useState('');
 const [saving,setSaving]=useState(false);
 const [saveFailed,setSaveFailed]=useState(false);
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
  try{await save(licenseFile,document.text);}catch{setSaveFailed(true);}finally{setSaving(false);}
 }
 return <Modal.Backdrop isOpen onOpenChange={open=>{if(!open)close();}} className="project-modal-backdrop">
  <Modal.Container size="lg" className="license-container"><Modal.Dialog aria-label={t('auth:about')} className="license-dialog">
   <Modal.Header className="flex-row items-center gap-3">
    <img src="/app.svg" width="42" height="42" alt=""/>
    <div><Modal.Heading>JT808 Simulator</Modal.Heading>
     <div className="text-xs text-muted">{t('auth:version')} {metadata.version} · Apache-2.0 · hylexus</div>
    </div>
   </Modal.Header>
   {failed?<div role="alert">{t('auth:licensesFailed')} <Button onPress={()=>setAttempt(n=>n+1)}>{t('common:refresh')}</Button></div>
   :!document?<p role="status">{t('common:loading')}</p>:<>
    <div className="flex items-center gap-2"><Search size={16} className="text-muted"/>
     <Input variant="secondary" aria-label={t('auth:licenseSearch')} placeholder={t('auth:licenseSearch')} value={search}
      onChange={event=>{setSearch(event.target.value);setSelection('');}} className="flex-1"/>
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

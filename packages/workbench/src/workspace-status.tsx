import {useEffect,useState} from 'react';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {CircleAlert,Copy,Database,FolderOpen,RefreshCw} from 'lucide-react';
import type {SimulatorError} from './contracts';
import type {AccountConnection,DesktopWorkspace} from './project-contracts';
import {useWorkbenchTranslation} from './localization-react';
import {Button,Details} from './ui';

export function WorkspaceInfo({workspace,compact=false}:{workspace:DesktopWorkspace;compact?:boolean}){
 const {t}=useWorkbenchTranslation();
 const [info,setInfo]=useState<Awaited<ReturnType<DesktopWorkspace['info']>>>();
 const [feedback,setFeedback]=useState('');
 useEffect(()=>{
  let live=true;
  void workspace.info().then(value=>{if(live)setInfo(value);},()=>{if(live)setFeedback('infoFailed');});
  return ()=>{live=false;};
 },[workspace]);
 async function copy(root:string){
  try{await navigator.clipboard.writeText(root);setFeedback('copied');}
  catch{setFeedback('copyFailed');}
 }
 async function open(){
  setFeedback('');
  try{await workspace.openDirectory();}catch{setFeedback('openFailed');}
 }
 return <section className="workspace-info" aria-label={t('startup:info')}>
  {!compact&&info&&<div className="flex flex-wrap items-center gap-2">
   <Database size={15} aria-hidden="true"/><strong>{t('startup:info')}</strong>
   <span>Desktop · {info.platform} {info.arch}</span>
   <Chip size="sm" color={info.build==='Debug'?'warning':'accent'} variant="soft">{info.build}</Chip>
   <span>{info.actual===null?t('startup:supported'):t('startup:schema')} v{info.actual??info.supported}</span>
  </div>}
  {info&&<>
   <div className="workspace-path"><span>{t('startup:directory')}</span><code>{info.root}</code></div>
   <div className="flex flex-wrap gap-2">
    <Button size="sm" variant="secondary" onPress={()=>void copy(info.root)}><Copy size={14}/>{t('startup:copy')}</Button>
    <Button size="sm" variant="secondary" onPress={()=>void open()}><FolderOpen size={14}/>{t(info.platform==='macOS'?'startup:finder':'startup:open')}</Button>
   </div>
  </>}
  {feedback&&<span role="status" className={feedback==='copied'?'text-success':'text-danger'}>{t('startup:'+feedback)}</span>}
 </section>;
}

const causes=['newer','locked','corrupt','permission','full','backup','migration','unavailable'];
export function WorkspaceFailure({connection,error,retry}:{connection:AccountConnection;error:SimulatorError;retry:()=>void}){
 const {t}=useWorkbenchTranslation();
 const cause=causes.find(name=>error.code==='workspace.'+name)??(connection.kind==='web'?'web':'unknown');
 const {actual,supported}=error.messageParams??{};
 return <Card className="workbench-startup workspace-failure" aria-labelledby="workspace-failure-title">
  <Card.Header className="workbench-startup-brand">
   <div className="workbench-startup-mark"><CircleAlert size={27} aria-hidden="true"/></div>
   <div><Card.Description>JT808 Simulator · {t('startup:failed')}</Card.Description>
    <h1 id="workspace-failure-title"><span role="alert">{t('startup:'+cause+'.title')}</span></h1></div>
  </Card.Header>
  <Card.Content className="gap-4">
   <p>{t('startup:'+cause+'.hint')}</p>
   {cause==='newer'&&actual&&supported&&<div className="flex flex-wrap gap-2">
    <Chip variant="soft" color="warning">{t('startup:schema')} v{actual}</Chip>
    <Chip variant="soft" color="accent">{t('startup:supported')} v{supported}</Chip>
   </div>}
   {connection.workspace&&<WorkspaceInfo workspace={connection.workspace} compact/>}
   <Details summary={t('startup:details')}>
    <pre>{[error.code??error.category,error.path,error.message].filter(Boolean).join('\n')}</pre>
   </Details>
  </Card.Content>
  <Card.Footer className="justify-end">
   <Button variant="primary" onPress={retry}><RefreshCw size={15}/>{t('startup:retry')}</Button>
  </Card.Footer>
 </Card>;
}

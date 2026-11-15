import {DiagnosticDetails} from './diagnostic-details';
import type {SimulatorError} from './contracts';
import {useWorkbenchTranslation} from './localization-react';
import {message,translate as t} from './localization.ts';
import {InlineAlert} from './inline-alert';
import {useEffect,useId,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {Drawer} from '@heroui/react/drawer';
import {Chip} from '@heroui/react/chip';
import {Alert} from '@heroui/react/alert';
import {useWorkbenchNotifications} from './workbench-notifications';
import {BookOpen,Library,Link2,RefreshCw,Save,Unlink,X} from 'lucide-react';
import type {Edition,ProjectConfig,ResourceTarget,SharedResourceDetails,SharedResourceKind,SharedResourcePage,SharedResourceSummary} from './contracts';
import {hostError} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {Button,Details,Input,Label} from './ui';
import {PageNavigation} from './page-navigation';
import {bindingFor,detachResource,targetLabel} from './shared-resource-state';
import {CodeDiff} from './code-diff';
import {groupServer,projectServerDefaults} from './project-connections';
import {SharedResourceSelectionTable} from './shared-resource-selection-table';

interface Props {
 adapter:ProjectAdapter;config:ProjectConfig;target:ResourceTarget;kind:SharedResourceKind;
 onChange:(config:ProjectConfig,target?:ResourceTarget)=>void;
 onLibrary:(resourceId?:string,kind?:SharedResourceKind)=>void;onError:(error:unknown)=>void;
 versions?:readonly Edition[];inherited?:boolean;allowSelection?:boolean;triggerLabel?:string;
 /** Connection fields stay between their own heading/trigger and source actions. */
 heading?:ReactNode;children?:ReactNode;actions?:ReactNode;showOrigin?:boolean;allowInheritance?:boolean;showActions?:boolean;
}
export function SharedResourcePicker({adapter,config,target,kind,onChange,onLibrary,onError,versions,inherited=false,allowSelection=true,triggerLabel=t('scenarios:resourcePicker.choose'),heading,children,actions,showOrigin=true,allowInheritance=true,showActions=true}:Props){
 useWorkbenchTranslation();
 const notifications=useWorkbenchNotifications();
 const binding=bindingFor(config,target),common=bindingFor(config,{type:'commonServer'});
 const current=useRef({config,onChange,onError});current.current={config,onChange,onError};
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const formId=useId();
 const [open,setOpen]=useState(false),[page,setPage]=useState(0),[list,setList]=useState<SharedResourcePage>(),[loading,setLoading]=useState(false);
 const [selected,setSelected]=useState(''),[selectedRevision,setSelectedRevision]=useState<number>(),[resource,setResource]=useState<SharedResourceDetails>(),[origin,setOrigin]=useState<SharedResourceDetails>();
 const [detailRequest,setDetailRequest]=useState(0);
 const [busy,setBusy]=useState(false),[error,setError]=useState<SimulatorError|undefined>(),[path,setPath]=useState(target.type==='scenario'?target.path:'');
 const [publishing,setPublishing]=useState(false),[publishName,setPublishName]=useState(''),[publishDescription,setPublishDescription]=useState('');
 useEffect(()=>{setPath(target.type==='scenario'?target.path:'');setOpen(false);setSelected('');setSelectedRevision(undefined);setResource(undefined);setPublishing(false);},[target.type,target.type==='scenario'?target.path:target.type==='groupServer'?target.index:'']);
 useEffect(()=>{let stale=false;setOrigin(undefined);if(!binding||!showActions)return;void adapter.call('sharedResourceGet',{resourceId:binding.resourceId}).then(value=>{if(!stale)setOrigin(value);}).catch(error=>{if(!stale)current.current.onError(error);});return()=>{stale=true;};},[adapter,binding?.resourceId,binding?.revision,showActions]);
 useEffect(()=>{let stale=false;if(!open)return;setLoading(true);void adapter.call('sharedResourceList',{kind,offset:page*20,limit:20}).then(value=>{if(!stale){setList(value);setPage(value.offset/20);}}).catch(error=>{if(!stale)setError(hostError(error).detail);}).finally(()=>{if(!stale)setLoading(false);});return()=>{stale=true;};},[adapter,kind,page,open]);
 useEffect(()=>{let stale=false;setResource(undefined);if(!selected||!open)return;void adapter.call('sharedResourceGet',{resourceId:selected,revision:selectedRevision}).then(value=>{if(!stale)setResource(value);}).catch(error=>{if(!stale)setError(hostError(error).detail);});return()=>{stale=true;};},[adapter,selected,selectedRevision,detailRequest,open]);
 const close=()=>{if(!busy){setOpen(false);setPublishing(false);setError(undefined);}};
 const manageLibrary=()=>{close();onLibrary(undefined,kind);};
 const choose=(value:SharedResourceDetails)=>{setError(undefined);setOpen(true);setSelected(value.id);setSelectedRevision(value.revision);setResource(value);};
 const selectResource=(item:SharedResourceSummary)=>{if(loading||busy)return;setSelected(item.id);setSelectedRevision(item.revision);setResource(undefined);setDetailRequest(value=>value+1);setError(undefined);};
 const selectionReady=Boolean(resource&&resource.id===selected&&(selectedRevision===undefined||resource.revision===selectedRevision));
 const apply=async()=>{
  if(!resource||!selectionReady)return;setBusy(true);setError(undefined);
  try{
   const destination=target.type==='scenario'?{...target,path}:target;
   const next=await adapter.call('sharedResourceApply',{resourceId:resource.id,revision:resource.revision,target:destination,inherited,config});
   if(!mounted.current)return;
   if(current.current.config!==config)throw new Error(t('scenarios:resourcePicker.draftChanged'));
   current.current.onChange(next,destination);setOpen(false);notifications?.notify('info',message('scenarios:resourcePicker.applied',{name:resource.name,revision:resource.revision}));
  }catch(error){if(mounted.current)setError(hostError(error).detail);}
  finally{if(mounted.current)setBusy(false);}
 };
 const incompatible=resource?.data.kind==='scenario'&&versions?.some(version=>!resource.compatibleVersions.includes(version));
 const collision=target.type==='scenario'&&path!==target.path&&Object.hasOwn(config.resources,path);
 const before=target.type==='scenario'?config.resources[path]??'':JSON.stringify(target.type==='commonServer'?projectServerDefaults(config):groupServer(config,target.index),null,2);
 const publish=async()=>{
  setBusy(true);setError(undefined);
  try{
   const data=kind==='scenario'&&target.type==='scenario'?{kind:'scenario' as const,content:config.resources[target.path]}:{kind:'server' as const,...projectServerDefaults(config)};
   if(data.kind==='server'&&target.type==='groupServer'){
    const server=groupServer(config,target.index);data.host=server.host;data.tcpPort=server.transport==='tcp'?server.port:null;data.udpPort=server.transport==='udp'?server.port:null;
   }
   const created=await adapter.call('sharedResourceCreate',{name:publishName,description:publishDescription,data});
   if(mounted.current){setPublishing(false);onLibrary(created.id,created.kind);notifications?.notify('success',message('scenarios:resourcePicker.published',{name:created.name,revision:created.revision}));}
  }catch(error){if(mounted.current)setError(hostError(error).detail);}
  finally{if(mounted.current)setBusy(false);}
 };
 const trigger=allowSelection&&<Button size="sm" variant="secondary" isDisabled={busy} onPress={()=>{setPublishing(false);setOpen(true);setError(undefined);}} aria-haspopup="dialog"><Library size={14}/>{triggerLabel}</Button>;
 return <div className={`shared-resource-picker${heading?' shared-resource-picker-with-fields':''}${!showActions?' shared-resource-picker-trigger-only':''}`}>
  {(heading||trigger)&&<div className="shared-resource-picker-heading">{heading}{trigger}</div>}
  {children}
  {showActions&&<div className="shared-resource-actions">
   {actions}
   {binding&&showOrigin&&<span className="shared-resource-origin"><Chip size="sm" variant="soft" color="accent"><Link2 size={12}/>{binding.name} · v{binding.revision}</Chip>{binding.inherited&&<span className="hint">{t('scenarios:resourcePicker.inherit')}</span>}</span>}
   {binding&&origin?.deleted&&<span className="hint">{t('scenarios:resourcePicker.deletedSource')}</span>}
   {binding&&<Button size="sm" variant="ghost" onPress={()=>onLibrary(binding.resourceId,kind)}>{t('scenarios:resourcePicker.viewSource')}</Button>}
   {binding&&origin&&!origin.deleted&&origin.latestRevision>binding.revision&&<Button size="sm" tone="accent" onPress={()=>choose(origin)}><RefreshCw size={12}/>{t('scenarios:resourcePicker.updateVersion',{revision:origin.latestRevision})}</Button>}
   {binding&&<Button size="sm" variant="ghost" tone="warning" onPress={()=>current.current.onChange(detachResource(current.current.config,target))}><Unlink size={12}/>{t('scenarios:resourcePicker.detach')}</Button>}
   {!binding&&(kind==='server'||target.type==='scenario'&&Boolean(config.resources[target.path]))&&<Button size="sm" variant="secondary" tone="accent" isDisabled={busy} onPress={()=>{setOpen(false);setPublishing(true);setError(undefined);setPublishName(kind==='scenario'&&target.type==='scenario'?target.path:t('scenarios:library.servers'));}}><Save size={14}/>{t('scenarios:resourcePicker.publish')}</Button>}
   {allowInheritance&&target.type==='groupServer'&&common&&<Button size="sm" variant="ghost" isDisabled={busy} onPress={()=>{setBusy(true);void adapter.call('sharedResourceApply',{resourceId:common.resourceId,revision:common.revision,target,inherited:true,config}).then(next=>{if(mounted.current&&current.current.config===config)current.current.onChange(next,target);}).catch(error=>current.current.onError(error)).finally(()=>{if(mounted.current)setBusy(false);});}}>{t('scenarios:resourcePicker.inherit')}</Button>}
  </div>}
  <Drawer.Backdrop isOpen={open||publishing} onOpenChange={value=>{if(!value)close();}} isDismissable={!busy} isKeyboardDismissDisabled={busy}>
   <Drawer.Content placement="right"><Drawer.Dialog className="shared-resource-drawer" aria-label={publishing?t('scenarios:resourcePicker.publishTitle'):kind==='server'?t('scenarios:resourcePicker.referenceServer'):t('scenarios:resourcePicker.referenceScenario')}>
    <Drawer.Header className="shared-resource-drawer-heading"><div><Drawer.Heading>{publishing?t('scenarios:resourcePicker.publish'):kind==='server'?t('scenarios:resourcePicker.referenceServer'):t('scenarios:resourcePicker.referenceScenario')}</Drawer.Heading><p className="hint">{targetLabel(target)} · {publishing?t('scenarios:resourcePicker.reusable'):t('scenarios:resourcePicker.confirmHint')}</p></div><Button variant="ghost" isIconOnly isDisabled={busy} aria-label={t('scenarios:resourcePicker.close')} onPress={close}><X size={16}/></Button></Drawer.Header>
    <Drawer.Body>
     {publishing?<form id={formId} className="shared-resource-publish" aria-label={t('scenarios:resourcePicker.publishTitle')} onSubmit={event=>{event.preventDefault();void publish();}}><div className="project-form-grid"><Label>{t('scenarios:library.resourceName')}<Input aria-label={t('scenarios:resourcePicker.publishName')} value={publishName} onChange={event=>setPublishName(event.target.value)}/></Label><Label>{t('scenarios:library.description')}<Input aria-label={t('scenarios:resourcePicker.publishDescription')} value={publishDescription} onChange={event=>setPublishDescription(event.target.value)}/></Label></div><p className="hint">{t('scenarios:resourcePicker.publishNote')}</p></form>:<>
      <div className="shared-resource-drawer-tools"><span className="hint">{loading?t('scenarios:library.loading'):t('scenarios:resourcePicker.accountLibrary')}</span><Button variant="ghost" isDisabled={busy} onPress={manageLibrary}><BookOpen size={13}/>{t('scenarios:resourcePicker.manage')}</Button></div>
      <div className="shared-resource-choice-heading"><h3>{kind==='server'?t('scenarios:resources.chooseServer'):t('scenarios:resources.chooseScenario')}</h3><span className="hint">{t('scenarios:resourcePicker.selectHint')}</span></div>
      <SharedResourceSelectionTable kind={kind} entries={list?.entries??[]} {...{selected,selectedRevision,loading}} disabled={busy} onSelect={selectResource}/>
      <PageNavigation label={t('scenarios:resourcePicker.pagination')} page={page} pageCount={Math.ceil((list?.total??0)/20)} onPageChange={setPage} summary={t('scenarios:library.total',{count:list?.total??0})} compact isDisabled={loading||busy}/>
      {!loading&&list?.total===0&&<p className="hint">{t('scenarios:resourcePicker.empty')}</p>}
      {selected&&!resource&&!error&&<p role="status" className="hint">{t('scenarios:resourcePicker.loading')}</p>}
      {resource&&<section className="shared-resource-selection" aria-label={t('scenarios:resourcePicker.preview')}><div className="shared-resource-selected-title"><strong>{resource.name}</strong><Chip size="sm" variant="soft" color="accent">v{resource.revision}</Chip></div>{resource.description&&<p className="hint">{resource.description}</p>}
       {resource.data.kind==='server'?<dl className="shared-resource-facts"><div><dt>{t('scenarios:resourcePicker.address')}</dt><dd><code>{resource.data.host}</code></dd></div><div><dt><Chip size="sm" variant="soft" color="accent">TCP</Chip></dt><dd>{resource.data.tcpPort??t('scenarios:library.notConfigured')}</dd></div><div><dt><Chip size="sm" variant="soft" color="warning">UDP</Chip></dt><dd>{resource.data.udpPort??t('scenarios:library.notConfigured')}</dd></div></dl>:<><Label>{t('scenarios:resourcePicker.projectPath')}<Input aria-label={t('scenarios:resourcePicker.referencePath')} value={path} onChange={event=>setPath(event.target.value)}/></Label><p className={incompatible?'warning':'hint'}>{t('scenarios:resourcePicker.compatible',{versions:resource.compatibleVersions.join(' / '),warning:incompatible?t('scenarios:resourcePicker.incompatible'):''})}</p></>}
       <p className="hint">{t('scenarios:resourcePicker.pinned',{revision:resource.revision})}</p>
       <Details stateId="shared-resource-picker:details:1" key={`${resource.id}:${resource.revision}`} summary={t('scenarios:resourcePicker.diff')}><CodeDiff stateId={`resource-diff:${resource.id}:${resource.revision}`} beforeLabel={t('scenarios:resourcePicker.before')} afterLabel={t('scenarios:resourcePicker.after')} before={before} after={resource.data.kind==='scenario'?resource.data.content:JSON.stringify(resource.data,null,2)}/></Details>
       {collision&&<InlineAlert status="warning" title={t('scenarios:resourcePicker.pathUsed')}>{t('scenarios:resourcePicker.pathUsedNote')}</InlineAlert>}
      </section>}
     </>}
     {error&&<Alert status="danger" role="alert"><Alert.Indicator/><Alert.Content><Alert.Title>{t('scenarios:resourcePicker.incomplete')}</Alert.Title><DiagnosticDetails error={error} stateId="resource-picker-diagnostic"/></Alert.Content></Alert>}
    </Drawer.Body>
    <Drawer.Footer className="shared-resource-drawer-footer"><p className="hint">{publishing?t('scenarios:resourcePicker.publishFooter'):t('scenarios:resourcePicker.applyFooter')}</p><div><Button variant="ghost" isDisabled={busy} onPress={close}>{t('scenarios:resourcePicker.cancel')}</Button>{publishing?<Button type="submit" form={formId} className="primary" isDisabled={busy||!publishName.trim()}>{t('scenarios:resourcePicker.saveLibrary')}</Button>:<Button className="primary" isDisabled={busy||!selectionReady||!resource||Boolean(incompatible)||collision||resource.deleted} onPress={()=>void apply()}>{t('scenarios:resourcePicker.applyVersion',{revision:selectionReady?resource?.revision:'…'})}</Button>}</div></Drawer.Footer>
   </Drawer.Dialog></Drawer.Content>
  </Drawer.Backdrop>
 </div>;
}

import {DiagnosticDetails} from './diagnostic-details';
import type {SimulatorError} from './contracts';
import {useWorkbenchTranslation} from './localization-react';
import {message,type LocalizedMessage,translate as t} from './localization.ts';
import {InlineAlert} from './inline-alert';
import {useEffect,useState} from 'react';
import {Alert} from '@heroui/react/alert';
import {Chip} from '@heroui/react/chip';
import {Drawer} from '@heroui/react/drawer';
import {Table} from '@heroui/react/table';
import {TextField} from '@heroui/react/textfield';
import {RefreshCw,Trash2,X} from 'lucide-react';
import type {ProjectDetails,SharedResourceDetails,SharedResourceUpdatePreview,SharedResourceUsagePage} from './contracts';
import {hostError} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {Button,Checkbox,Details,Input,Label} from './ui';
import {CodeDiff} from './code-diff';
import {CodeEditor} from './code-editor';
import {PageNavigation} from './page-navigation';
import {ProjectToolTabs} from './project-tool-tabs';
import {targetLabel} from './shared-resource-state';
import {useViewState} from './view-state';



/** Inspect immutable saved revisions independently of the live editing draft. */
export function SharedResourceInspector({adapter,resource,dirtyProjects,onClose,onDeleted,onUpdated,onOpenProject,onNotice}:{adapter:ProjectAdapter;resource:SharedResourceDetails;dirtyProjects:readonly string[];onClose:()=>void;onDeleted:()=>void;onUpdated:(projects:ProjectDetails[])=>void;onOpenProject:(id:string,name:string)=>void;onNotice:(message:LocalizedMessage)=>void}){
 useWorkbenchTranslation();
 const tabs=[['versions',t('scenarios:inspector.history')],['usage',t('scenarios:inspector.usage')]] as const;
 const [active,setActive]=useViewState<'versions'|'usage'>('tab','versions');
 const [history,setHistory]=useViewState<SharedResourceDetails|undefined>('history',undefined,'data');
 const [version,setVersion]=useViewState('version',String(resource.revision));
 const [usagePage,setUsagePage]=useViewState('usagePage',0);
 const [usage,setUsage]=useViewState<SharedResourceUsagePage|undefined>(`usage:${usagePage}`,undefined,'data');
 const [checked,setChecked]=useViewState<string[]>('checked',[]);
 const [preview,setPreview]=useViewState<SharedResourceUpdatePreview|undefined>('preview',undefined,'data');
 const [busy,setBusy]=useState(false),[error,setError]=useState<SimulatorError|undefined>(),[deleteOpen,setDeleteOpen]=useState(false),[generation,setGeneration]=useState(0);
 const saved=history??resource;
 const work=async(action:()=>Promise<void>)=>{setBusy(true);setError(undefined);try{await action();}catch(error){setError(hostError(error).detail);}finally{setBusy(false);}};
 useEffect(()=>{
  if(active!=='usage')return;let stale=false;
  void adapter.call('sharedResourceUsage',{resourceId:resource.id,offset:usagePage*20,limit:20}).then(value=>{if(!stale){setUsage(value);setUsagePage(value.offset/20);}}).catch(error=>{if(!stale)setError(hostError(error).detail);});
  return()=>{stale=true;};
 },[adapter,resource.id,active,usagePage,generation]);
 const chosen=usage?.entries.filter(project=>checked.includes(project.projectId))??[];
 const dirtyChosen=chosen.some(project=>dirtyProjects.includes(project.projectId));
 const dirtyPreview=preview?.projects.some(project=>dirtyProjects.includes(project.projectId));
 const readVersion=()=>void work(async()=>{const value=await adapter.call('sharedResourceGet',{resourceId:resource.id,revision:Number(version)});setHistory(value);setPreview(undefined);});
 const previewUpdates=()=>void work(async()=>setPreview(await adapter.call('sharedResourceUpdatesPreview',{resourceId:resource.id,revision:saved.revision,projects:chosen.map(project=>({projectId:project.projectId,revision:project.projectRevision}))})));
 const applyUpdates=()=>void work(async()=>{
  if(!preview)return;
  const projects=await adapter.call('sharedResourceUpdatesApply',{resourceId:preview.resource.id,revision:preview.resource.revision,projects:preview.projects.map(project=>({projectId:project.projectId,revision:project.expectedRevision}))});
  onUpdated(projects);setPreview(undefined);setGeneration(value=>value+1);onNotice(message('scenarios:inspector.updated',{count:projects.length}));
 });
 const remove=()=>void work(async()=>{await adapter.call('sharedResourceDelete',{resourceId:resource.id,expectedRevision:resource.latestRevision});onNotice(message('scenarios:inspector.deleted'));onDeleted();});
 return <Drawer.Backdrop isOpen onOpenChange={open=>{if(!open&&!busy)onClose();}} isDismissable={!busy} isKeyboardDismissDisabled={busy}>
  <Drawer.Content placement="right"><Drawer.Dialog className="shared-resource-inspector" aria-label={t('scenarios:inspector.title')}>
   <Drawer.Header className="shared-resource-drawer-heading"><div><Drawer.Heading>{t('scenarios:inspector.title')}</Drawer.Heading><p className="hint">{t('scenarios:inspector.latest',{name:resource.name,revision:resource.latestRevision,deleted:resource.deleted?t('resources:sourceDeletedSuffix'):''})}</p></div><Button variant="ghost" isIconOnly aria-label={t('scenarios:inspector.close')} isDisabled={busy} onPress={onClose}><X size={16}/></Button></Drawer.Header>
   <Drawer.Body>
    {error&&<Alert status="danger" role="alert"><Alert.Indicator/><Alert.Content><Alert.Title>{t('diagnostics:title')}</Alert.Title><DiagnosticDetails error={error} stateId="resource-diagnostic"/></Alert.Content></Alert>}
    <ProjectToolTabs stateId="resource-inspector" label={t('scenarios:inspector.resourceTabs')} tabs={tabs} active={active} onSelect={tab=>{if(!busy){setActive(tab);setDeleteOpen(false);}}} className="shared-inspector-views" context={<Chip size="sm" variant="soft" color="accent">{t('scenarios:inspector.savedVersion',{revision:saved.revision})}</Chip>}>
     {active==='versions'?<section className="shared-resource-detail" aria-label={t('scenarios:library.details')}>
      <div className="shared-resource-version"><TextField variant="secondary" value={version} onChange={setVersion}><Label>{t('scenarios:inspector.viewVersion')}</Label><Input inputMode="numeric"/></TextField><Button tone="accent" onPress={readVersion} isDisabled={busy||!/^\d+$/.test(version)||Number(version)<1||Number(version)>resource.latestRevision}>{t('scenarios:inspector.readHistory')}</Button></div>
      <h3>{saved.name} · v{saved.revision}</h3>{saved.description&&<p className="hint">{saved.description}</p>}
      {saved.data.kind==='server'?<dl className="shared-resource-facts"><div><dt>{t('scenarios:library.serverHost')}</dt><dd><code>{saved.data.host}</code></dd></div><div><dt><Chip size="sm" variant="soft" color="accent">TCP</Chip></dt><dd><code>{saved.data.tcpPort??t('scenarios:library.notConfigured')}</code></dd></div><div><dt><Chip size="sm" variant="soft" color="warning">UDP</Chip></dt><dd><code>{saved.data.udpPort??t('scenarios:library.notConfigured')}</code></dd></div></dl>:<><p className="hint">{t('scenarios:inspector.compatible',{versions:saved.compatibleVersions.join(' / ')})}</p><CodeEditor stateId="shared-resource-inspector:codeeditor:1" label={t('scenarios:library.preview')} value={saved.data.content} readOnly rows={12}/></>}
      <p className="hint">{t('scenarios:inspector.readNote')}</p>
      <div className="shared-resource-delete"><Button variant="danger-soft" isDisabled={resource.deleted||busy} onPress={()=>setDeleteOpen(true)}><Trash2 size={14}/>{t('scenarios:inspector.deleteResource')}</Button>
       {deleteOpen&&<InlineAlert status="warning" role="alert" title={t('scenarios:inspector.confirmDelete')} actions={<><Button onPress={()=>setDeleteOpen(false)} isDisabled={busy}>{t('scenarios:inspector.cancelDelete')}</Button><Button variant="danger" onPress={remove} isDisabled={busy}>{t('scenarios:inspector.deleteConfirmed')}</Button></>}>{t('scenarios:inspector.deleteNote')}</InlineAlert>}
      </div>
     </section>:<section className="shared-resource-usage" aria-label={t('scenarios:inspector.projectUsage')}>
      <div className="shared-resource-usage-heading"><h3>{t('scenarios:inspector.projects')}</h3><Chip size="sm" variant="soft">{t('scenarios:inspector.projectCount',{count:usage?.total??0})}</Chip><Button variant="ghost" tone="accent" isDisabled={busy} onPress={()=>setGeneration(value=>value+1)}><RefreshCw size={14}/>{t('scenarios:inspector.refresh')}</Button></div>
      <p className="hint">{t('scenarios:inspector.updateNote',{revision:saved.revision})}</p>
      <Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label={t('scenarios:inspector.referenceProjects')}><Table.Header><Table.Column isRowHeader>{t('scenarios:inspector.project')}</Table.Column><Table.Column>{t('scenarios:inspector.pinned')}</Table.Column><Table.Column>{t('scenarios:inspector.status')}</Table.Column><Table.Column>{t('scenarios:inspector.selectUpdate')}</Table.Column></Table.Header><Table.Body>{usage?.entries.map(project=><Table.Row key={project.projectId}>
       <Table.Cell><Button variant="ghost" tone="accent" onPress={()=>{onClose();onOpenProject(project.projectId,project.projectName);}}>{project.projectName}</Button><small className="cell-secondary">{t('scenarios:inspector.projectRevision',{revision:project.projectRevision})}</small></Table.Cell>
       <Table.Cell>{project.bindings.map(binding=><div key={JSON.stringify(binding.target)}>{targetLabel(binding.target)} · v{binding.revision}</div>)}</Table.Cell><Table.Cell>{project.activeRun?t('scenarios:inspector.running'):t('scenarios:inspector.stopped')}{dirtyProjects.includes(project.projectId)&&<small className="warning">{t('scenarios:inspector.unsaved')}</small>}</Table.Cell>
       <Table.Cell><Checkbox label={t('scenarios:inspector.updateProject',{name:project.projectName})} checked={checked.includes(project.projectId)} disabled={dirtyProjects.includes(project.projectId)||resource.deleted||busy} onChange={value=>{setChecked(previous=>value?[...previous,project.projectId]:previous.filter(id=>id!==project.projectId));setPreview(undefined);}}/></Table.Cell>
      </Table.Row>)}</Table.Body></Table.Content></Table.ScrollContainer></Table>
      <PageNavigation label={t('scenarios:inspector.pagination')} page={usagePage} pageCount={Math.ceil((usage?.total??0)/20)} onPageChange={setUsagePage} summary={t('scenarios:inspector.totalProjects',{count:usage?.total??0})} isDisabled={busy}/>
      {usage?.total===0?<p className="hint">{t('scenarios:inspector.noReferences')}</p>:<Button tone="accent" isDisabled={busy||!chosen.length||dirtyChosen||resource.deleted} onPress={previewUpdates}>{t('scenarios:inspector.previewUpdate',{revision:saved.revision})}</Button>}
      {preview&&<section className="shared-resource-update-preview" aria-label={t('scenarios:inspector.updatePreview')}><h3>{t('scenarios:inspector.diffHeading',{name:preview.resource.name,revision:preview.resource.revision})}</h3>{preview.projects.map(project=><section key={project.projectId}><h4>{project.name} · r{project.expectedRevision} → r{project.expectedRevision+1}</h4>{project.changes.map((change,index)=><Details stateId={`change:${project.projectId}:${index}`} key={index} defaultOpen summary={targetLabel(change.target)}><CodeDiff stateId={`resource-update:${project.projectId}:${index}`} label={t('scenarios:inspector.diffLabel',{name:project.name,target:targetLabel(change.target)})} beforeLabel={t('scenarios:inspector.beforeLabel',{name:project.name,index:index+1})} afterLabel={t('scenarios:inspector.afterLabel',{name:project.name,index:index+1})} before={typeof change.before==='string'?change.before:JSON.stringify(change.before,null,2)} after={typeof change.after==='string'?change.after:JSON.stringify(change.after,null,2)}/></Details>)}</section>)}<p className="hint">{t('scenarios:inspector.atomicNote')}</p><Button variant="primary" tone="success" isDisabled={busy||dirtyPreview||resource.deleted} onPress={applyUpdates}>{t('scenarios:inspector.confirmUpdates',{count:preview.projects.length})}</Button></section>}
     </section>}
    </ProjectToolTabs>
   </Drawer.Body>
   <Drawer.Footer className="shared-inspector-footer"><span className="hint">{t('scenarios:inspector.draftNote')}</span><Button onPress={onClose} isDisabled={busy}>{t('scenarios:inspector.back')}</Button></Drawer.Footer>
  </Drawer.Dialog></Drawer.Content>
 </Drawer.Backdrop>;
}

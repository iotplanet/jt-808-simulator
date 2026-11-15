import {DiagnosticDetails} from './diagnostic-details';
import type {SimulatorError} from './contracts';
import {useWorkbenchTranslation} from './localization-react';
import {message,resolveMessage,type LocalizedMessage,translate as t} from './localization.ts';
import {useViewState,useViewRef,useViewContext,ViewStateScope} from './view-state';
import {createContext,useCallback,useContext,useEffect,useId,useRef,useState} from 'react';
import type {CSSProperties,ReactNode} from 'react';
import {Table} from '@heroui/react/table';
import {Chip} from '@heroui/react/chip';
import {Alert} from '@heroui/react/alert';
import {TextField} from '@heroui/react/textfield';
import {InputGroup} from '@heroui/react/input-group';
import {Description} from '@heroui/react/description';
import {ChevronDown,ChevronUp,FilePlus2,Globe2,Link2,PanelLeftClose,PanelLeftOpen,RefreshCw,Save,Server,Waypoints,X} from 'lucide-react';
import type {ProjectDetails,SharedResourceData,SharedResourceDetails,SharedResourceKind,SharedResourcePage} from './contracts';
import {hostError} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {Button,Input,Label} from './ui';
import {ProjectToolTabs} from './project-tool-tabs';
import {PageNavigation} from './page-navigation';
import {CodeEditor} from './code-editor';
import {formatDateTime as formatTimestamp} from './display-time';
import {createScenarioTemplate,newBlankScenario,type ScenarioTemplateDraft} from './scenario-authoring';
import {useWorkbenchNotifications} from './workbench-notifications';
import {SharedResourceInspector} from './shared-resource-inspector';
import {ExpandableTableRow} from './expandable-table-row';
import {ServerPortField} from './server-port-field';
import {SharedSceneDocument,type SceneEditorPresentation} from './shared-scene-document';
import {EditorPaneResize} from './editor-pane-resize';
import {resourceDraftChanged} from './shared-resource-state';
import './shared-resources.css';

interface ResourceForm {id?:string;revision?:number;name:string;description:string;kind:SharedResourceKind;host:string;tcpPort:string;udpPort:string;content:string}
export interface ResourceLibraryState {kind?:SharedResourceKind;offset?:number;selected?:string;form?:ResourceForm;template?:ScenarioTemplateDraft;guide?:boolean;editors?:Record<string,ResourceForm>;savedForms?:Record<string,ResourceForm>}
function resourceForm(resource:SharedResourceDetails):ResourceForm {
 const data=resource.data;
 return {id:resource.id,revision:resource.revision,name:resource.name,description:resource.description,kind:resource.kind,host:data.kind==='server'?data.host:'',tcpPort:data.kind==='server'&&data.tcpPort?String(data.tcpPort):'',udpPort:data.kind==='server'&&data.udpPort?String(data.udpPort):'',content:data.kind==='scenario'?data.content:''};
}

// Collection cells are rendered from a separately committed snapshot. Controlled
// inputs read live state directly so React never restores stale text and resets
// the caret while the collection is catching up with an input event.
const ExpandedResourceContext=createContext<{resourceId:string|undefined;content:ReactNode}|null>(null);
function ExpandedResourcePanel({resourceId}:{resourceId:string}){
 useWorkbenchTranslation();
 const panel=useContext(ExpandedResourceContext);
 return panel?.resourceId===resourceId?panel.content:null;
}
export function SharedResourceLibrary({adapter,state,setState,dirtyProjects,onUpdated,onOpenProject,onNotice}:{adapter:ProjectAdapter;state:ResourceLibraryState;setState:(patch:Partial<ResourceLibraryState>)=>void;dirtyProjects:readonly string[];onUpdated:(projects:ProjectDetails[])=>void;onOpenProject:(id:string,name:string)=>void;onNotice?:(message:LocalizedMessage)=>void}){
 useWorkbenchTranslation();
 const tools=[['server',t('scenarios:library.servers')],['scenario',t('scenarios:library.scenarios')]] as const;
 const viewContext=useViewContext();
 const notifications=useWorkbenchNotifications();
 const notify=notifications?.notify,reportError=notifications?.reportError;
 const selected=state.selected,creating=Boolean(state.form&&!state.form.id);
 const form=creating?state.form:selected?(state.form?.id===selected?state.form:state.editors?.[selected]):undefined;
 const kind=(creating?form?.kind:state.kind)??form?.kind??'server',offset=state.offset??0;
 const [navigatorHidden,setNavigatorHidden]=useViewState('sceneNavigatorHidden',false),[navigatorWidth,setNavigatorWidth]=useViewState('sceneNavigatorWidth',210);
 const [editorEpoch,setEditorEpoch]=useState(0);
 const [scenePresentation,setScenePresentation]=useState<SceneEditorPresentation>('inline');
 const stateRef=useRef(state);stateRef.current=state;const pendingEditor=useViewRef<string|undefined>('pendingEditor',undefined);
 const table=useRef<HTMLDivElement>(null),reveal=useRef(false),panelId=useId();
 const attachPanel=useCallback((node:HTMLElement|null)=>{if(node&&reveal.current&&stateRef.current.kind!=='scenario'){node.querySelector('input,button')?.scrollIntoView({block:'nearest',inline:'nearest'});reveal.current=false;}},[]);
 const selectResource=(id:string)=>{if(busy)return;pendingEditor.current=id;reveal.current=true;setState({selected:id,template:undefined,guide:false});};
 const closeResource=()=>{if(busy)return;pendingEditor.current=undefined;const id=selected;setState({selected:undefined});Array.from(table.current?.querySelectorAll<HTMLButtonElement>('button[data-resource-toggle]')??[]).find(button=>button.dataset.resourceToggle===id)?.focus({preventScroll:true});};
 const [page,setPage]=useViewState<SharedResourcePage|undefined>(`page:${kind}:${offset}`,undefined,'data'),[resource,setResource]=useViewState<SharedResourceDetails|undefined>(`resource:${selected}`,undefined,'data');
 const [busy,setBusy]=useState(false),[formPending,setFormPending]=useState(false),[error,setError]=useState<SimulatorError|undefined>(),[notice,setNotice]=useState<LocalizedMessage>(''),[generation,setGeneration]=useState(0),[inspecting,setInspecting]=useViewState(`inspecting:${selected}`,false);
 useEffect(()=>{if(!notice)return;if(onNotice||notify){if(onNotice)onNotice(notice);else notify!('success',notice);setNotice('');return;}const timer=setTimeout(()=>setNotice(''),5000);return()=>clearTimeout(timer);},[notice,onNotice,notify]);
 const refresh=()=>setGeneration(value=>value+1);
 const work=async(action:()=>Promise<void>)=>{setBusy(true);setError(undefined);try{await action();}catch(error){setError(hostError(error).detail);reportError?.(error);}finally{setBusy(false);}};
 useEffect(()=>{let stale=false;void adapter.call('sharedResourceList',{kind,offset,limit:20}).then(value=>{if(!stale){setPage(value);if(value.offset!==offset)setState({offset:value.offset});}}).catch(e=>{if(!stale){setError(hostError(e).detail);reportError?.(e);}});return()=>{stale=true;};},[adapter,kind,offset,generation]);
 useEffect(()=>{let stale=false;if(!selected)return;void adapter.call('sharedResourceGet',{resourceId:selected}).then(value=>{if(!stale){setResource(value);if((pendingEditor.current===value.id||value.kind==='scenario')&&!value.deleted){pendingEditor.current=undefined;setState({editors:{...stateRef.current.editors,[value.id]:stateRef.current.editors?.[value.id]??resourceForm(value)},savedForms:{...stateRef.current.savedForms,[value.id]:stateRef.current.savedForms?.[value.id]??resourceForm(value)}});}}}).catch(e=>{if(!stale){setError(hostError(e).detail);reportError?.(e);}});return()=>{stale=true;};},[adapter,selected,generation]);
 const setForm=(next:ResourceForm)=>setState(next.id?{editors:{...stateRef.current.editors,[next.id]:next}}:{form:next});
 const change=(patch:Partial<ResourceForm>)=>setForm({...form!,...patch});
 const clearEditor=()=>{if(form&&viewContext)viewContext.store.drop([...viewContext.scope.path,`tool:resource-kind:${form.kind}`,`resource:${form.id??`new:${form.kind}`}`]);};
 const cancelEdit=()=>{if(!form?.id)setScenePresentation('inline');clearEditor();setEditorEpoch(value=>value+1);const editors={...stateRef.current.editors};if(form?.kind==='scenario'&&form.id&&stateRef.current.savedForms?.[form.id])editors[form.id]=stateRef.current.savedForms[form.id];else if(form?.id)delete editors[form.id];setState({form:undefined,editors,template:undefined,guide:false,...(form?.kind==='server'?{selected:undefined}:{})});};
 const create=()=>{setScenePresentation('inline');setInspecting(false);if(viewContext)viewContext.store.drop([...viewContext.scope.path,`tool:resource-kind:${kind}`,`resource:new:${kind}`]);setState({selected:undefined,form:{name:'',description:'',kind,host:'127.0.0.1',tcpPort:'3927',udpPort:'3721',content:kind==='scenario'?newBlankScenario({}).content:''},guide:false,template:undefined});setError(undefined);};
 const edit=()=>{if(resource&&!resource.deleted&&resource.revision===resource.latestRevision){setForm(stateRef.current.editors?.[resource.id]??resourceForm(resource));setInspecting(false);}};
 const save=()=>void work(async()=>{if(!form)return;const data:SharedResourceData=form.kind==='server'?{kind:'server',host:form.host,tcpPort:form.tcpPort?Number(form.tcpPort):null,udpPort:form.udpPort?Number(form.udpPort):null}:{kind:'scenario',content:form.content};
  const result=form.id?await adapter.call('sharedResourceSave',{resourceId:form.id,expectedRevision:form.revision!,name:form.name,description:form.description,data}):await adapter.call('sharedResourceCreate',{name:form.name,description:form.description,data});
  if(form.kind==='server')clearEditor();viewContext?.store.drop([...viewContext.scope.path,`inspector:${result.id}`]);setResource(result);setInspecting(false);
  const editors={...stateRef.current.editors,[result.id]:resourceForm(result)};
  setState({form:undefined,editors,savedForms:{...stateRef.current.savedForms,[result.id]:resourceForm(result)},selected:!form.id&&form.kind==='server'?undefined:result.id,template:undefined,guide:false,...(!form.id?{offset:0}:{})});
  // Preserve row order and the scroll anchor until the user explicitly refreshes.
  if(form.id)setPage(previous=>previous?{...previous,entries:previous.entries.map(entry=>entry.id===result.id?{...entry,name:result.name,description:result.description,revision:result.revision,latestRevision:result.latestRevision,updatedAt:result.updatedAt,compatibleVersions:result.compatibleVersions,server:result.data.kind==='server'?{host:result.data.host,tcpPort:result.data.tcpPort,udpPort:result.data.udpPort}:undefined}:entry)}:previous);
  else refresh();
  setNotice(message('scenarios:library.saved',{name:result.name,revision:result.revision}));
 });
 const portsValid=!form||form.kind!=='server'||[form.tcpPort,form.udpPort].every(value=>!value||/^\d+$/.test(value)&&Number(value)>0&&Number(value)<=65535)&&(Boolean(form.tcpPort)||Boolean(form.udpPort));
 const metadata=form&&<div className="shared-resource-fields shared-resource-basic-fields">
  <TextField fullWidth variant="primary" value={form.name} onChange={name=>change({name})} isDisabled={busy}><Label>{t('scenarios:library.resourceName')}</Label><Input placeholder={form.kind==='server'?t('scenarios:library.exampleServer'):t('scenarios:library.exampleScenario')}/></TextField>
  <TextField fullWidth variant="primary" value={form.description} onChange={description=>change({description})} isDisabled={busy}><Label>{t('scenarios:library.description')}<span className="muted">{t('scenarios:library.optional')}</span></Label><Input placeholder={t('scenarios:library.descriptionPlaceholder')}/></TextField>
 </div>;
 const editor=form&&(<ViewStateScope key={`${form.id??`new:${form.kind}`}:${form.kind==='server'?form.revision??0:editorEpoch}`} name={`resource:${form.id??`new:${form.kind}`}`}>{form.kind==='scenario'?<SharedSceneDocument presentation={scenePresentation} setPresentation={setScenePresentation} error={notifications?undefined:error} onDismissError={()=>setError(undefined)} id={form.id} name={form.name} revision={form.revision} content={form.content} metadata={metadata} dirty={resourceDraftChanged(form,form.id?state.savedForms?.[form.id]:undefined)} pending={formPending} busy={busy} guide={Boolean(state.guide)} template={state.template} navigatorHidden={navigatorHidden} onToggleNavigator={()=>setNavigatorHidden(value=>!value)} onContentChange={content=>change({content})} onPendingChange={setFormPending} onGuide={guide=>setState({guide})} onTemplate={template=>setState({template})} onGenerate={()=>{const template=state.template!;setForm({...form,name:form.name||template.name,content:createScenarioTemplate(template)});setState({template:undefined});}} onImport={()=>void work(async()=>{const file=await adapter.openFile();if(file)change({content:file.content});})} onInspect={()=>setInspecting(true)} onCancel={cancelEdit} onSave={save}/>:<section ref={attachPanel} className={`shared-resource-form${form.kind==='server'?' shared-server-form':''}`} aria-label={t('scenarios:library.editor')}>
  <header className="shared-resource-editor-heading"><h3>{form.kind==='server'?(form.id?t('scenarios:library.serverConfig'):t('scenarios:library.newServer')):form.name||t('scenarios:library.newScenario')}</h3><div className="shared-resource-editor-tools">{form.revision&&<Chip size="sm" variant="soft" color="accent">{t('scenarios:library.basedOn',{revision:form.revision})}</Chip>}{form.id&&<Button variant="ghost" tone="accent" onPress={()=>setInspecting(true)} isDisabled={busy}><Link2 size={14}/>{t('scenarios:library.inspect')}</Button>}</div></header>
  <>
   {metadata}
   <div className="shared-resource-fields shared-resource-connection-fields">
    <TextField fullWidth variant="primary" value={form.host} onChange={host=>change({host})} isDisabled={busy}><Label>{t('scenarios:library.host')}</Label><InputGroup fullWidth><InputGroup.Prefix><Globe2 size={16}/></InputGroup.Prefix><InputGroup.Input placeholder={t('scenarios:library.hostPlaceholder')}/></InputGroup></TextField>
    <ServerPortField adapter={adapter} host={form.host} transport="tcp" value={form.tcpPort} onChange={tcpPort=>change({tcpPort})} disabled={busy}/>
    <ServerPortField adapter={adapter} host={form.host} transport="udp" value={form.udpPort} onChange={udpPort=>change({udpPort})} disabled={busy}/>
   </div>
   <Description className={`shared-server-help${portsValid?'':' warning'}`}>{portsValid?t('scenarios:library.portHint'):t('scenarios:library.invalidPorts')}{' '}{t('scenarios:library.probeHelp',{loopback:t(adapter.kind==='web'?'scenarios:library.webLoopback':'scenarios:library.desktopLoopback')})}</Description>
  </>

  <footer className="shared-resource-editor-footer"><span className="shared-resource-save-note">{form.revision?t('scenarios:library.nextRevision',{revision:form.revision+1}):t('scenarios:library.referenceAfterSave')}</span><div className="shared-resource-editor-tools"><Button tone="warning" onPress={cancelEdit} isDisabled={busy}><X size={14}/>{t('scenarios:library.cancelEdit')}</Button><Button variant="primary" tone="success" onPress={save} isDisabled={busy||formPending||!form.name.trim()||!portsValid||form.kind==='server'&&!form.host.trim()}><Save size={13}/>{form.revision?t('scenarios:library.saveVersion',{revision:form.revision+1}):t('scenarios:library.saveShared')}</Button></div></footer>
 </section>}</ViewStateScope>);
 const detail=resource&&<section ref={attachPanel} className="shared-resource-detail" aria-label={t('scenarios:library.details')}><div className="project-section-toolbar"><h3>{resource.name} · v{resource.revision}{resource.deleted?t('scenarios:library.deletedSuffix'):''}</h3><Button tone="accent" onPress={edit} isDisabled={resource.deleted||busy}>{t('scenarios:library.editResource')}</Button><Button variant="ghost" tone="accent" onPress={()=>setInspecting(true)}><Link2 size={14}/>{t('scenarios:library.inspect')}</Button></div>{resource.description&&<p className="hint">{resource.description}</p>}
  {resource.data.kind==='server'?<dl className="shared-resource-facts"><div><dt>{t('scenarios:library.serverHost')}</dt><dd><code>{resource.data.host}</code></dd></div><div><dt>TCP</dt><dd><code>{resource.data.tcpPort??t('scenarios:library.notConfigured')}</code></dd></div><div><dt>UDP</dt><dd><code>{resource.data.udpPort??t('scenarios:library.notConfigured')}</code></dd></div></dl>:<CodeEditor stateId="shared-resource-library:codeeditor:1" label={t('scenarios:library.preview')} value={resource.data.content} readOnly rows={12}/>}
 </section>;
 return <main className={`shared-resource-library ${kind==='scenario'?'shared-scene-workspace':''}`} aria-label={t('scenarios:library.manage')}>

  <div className="shared-resource-content">
   {error&&!notifications&&<Alert status="danger" role="alert" className="shared-resource-feedback"><Alert.Indicator/><Alert.Content><Alert.Title>{t('diagnostics:title')}</Alert.Title><DiagnosticDetails error={error} stateId="resource-library-diagnostic"/></Alert.Content><Button variant="ghost" isIconOnly aria-label={t('scenarios:library.dismissError')} onPress={()=>setError(undefined)}><X size={15}/></Button></Alert>}
   {notice&&!notifications&&<Alert status="success" role="status" className="shared-resource-feedback"><Alert.Indicator/><Alert.Content><Alert.Title>{resolveMessage(notice)}</Alert.Title></Alert.Content><Button variant="ghost" isIconOnly aria-label={t('scenarios:library.dismissNotice')} onPress={()=>setNotice('')}><X size={15}/></Button></Alert>}
   <ProjectToolTabs className="shared-resource-views" stateId="resource-kind" label={t('scenarios:library.resourceType')} tabs={tools} active={kind} context={<div className="shared-resource-list-actions"><Button variant="ghost" tone="accent" onPress={refresh} isDisabled={busy} aria-label={t('scenarios:library.refreshResources')}><RefreshCw size={14}/>{t('scenarios:library.refresh')}</Button><Button className="primary" tone="accent" onPress={create} isDisabled={creating||busy}><FilePlus2 size={14}/>{t(kind==='server'?'scenarios:library.createServer':'scenarios:library.newScenario')}</Button></div>} onSelect={kind=>{if(!creating&&!busy){pendingEditor.current=undefined;setState({kind,offset:0,selected:undefined,template:undefined,guide:false});}}}>
    {kind==='scenario'?<div className={`shared-scene-layout ${navigatorHidden?'is-navigator-hidden':''}`} style={{'--scene-nav-width':`${navigatorWidth}px`} as CSSProperties}>{!navigatorHidden&&<><aside className="shared-scene-navigator" aria-label={t('scenarios:library.scenarioList')}><div className="shared-scene-list-heading"><Waypoints size={14}/><strong>{t('scenarios:library.scenario')}</strong><span>{page?.total??0}</span><Button variant="ghost" isIconOnly aria-label={t('scenarios:library.collapseList')} onPress={()=>setNavigatorHidden(true)}><PanelLeftClose size={14}/></Button></div><div className="shared-scene-list">{creating&&<div className="shared-scene-new">{t('scenarios:library.creating')}</div>}{[...(page?.entries??[]),...(resource&&resource.kind===kind&&!page?.entries.some(item=>item.id===resource.id)?[resource]:[])].map(item=>{const draft=state.editors?.[item.id],dirty=Boolean(draft&&resourceDraftChanged(draft,state.savedForms?.[item.id]));return <Button key={item.id} variant={selected===item.id&&!creating?'secondary':'ghost'} className="shared-scene-item" aria-label={t('scenarios:library.openScenario',{name:item.name})} aria-pressed={selected===item.id&&!creating} isDisabled={busy||creating} onPress={()=>{if(selected!==item.id)selectResource(item.id);}}><span><Waypoints size={13}/><strong>{item.name}</strong><small>v{draft?.revision??item.revision}{dirty&&<span className="shared-scene-dirty" aria-label={t('scenarios:library.unsaved')}> ●</span>}</small></span><small>{item.description||item.compatibleVersions.join(' / ')||t('scenarios:library.sharedScenario')}</small></Button>;})}{page?.total===0&&!creating&&<p className="hint">{t('scenarios:library.startHint')}</p>}</div><PageNavigation compact label={t('scenarios:library.pagination')} page={offset/20} pageCount={Math.ceil((page?.total??0)/20)} onPageChange={page=>{pendingEditor.current=undefined;setState({offset:page*20});}} summary={t('scenarios:library.total',{count:page?.total??0})} isDisabled={busy||creating}/></aside><EditorPaneResize label={t('scenarios:library.listWidth')} value={navigatorWidth} onChange={setNavigatorWidth}/></>}<div id={panelId} className="shared-scene-editor">{creating?editor:selected?resource?.id===selected?form?.id===selected?editor:detail:<p role="status" className="hint">{t('scenarios:library.loading')}</p>:<div className="shared-scene-empty">{navigatorHidden&&<Button variant="ghost" onPress={()=>setNavigatorHidden(false)}><PanelLeftOpen size={16}/>{t('scenarios:library.expandList')}</Button>}<Waypoints size={28}/><strong>{t('scenarios:library.chooseOrCreate')}</strong><p>{t('scenarios:library.emptyEditor')}</p><p>{t('scenarios:library.pinnedProjects')}</p></div>}</div></div>:creating?editor:<><ExpandedResourceContext.Provider value={{resourceId:selected,content:resource?.id===selected?(form?.id===selected?editor:detail):<p role="status" className="hint">{t('scenarios:library.loading')}</p>}}><div ref={table} className="shared-resource-table"><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label={t('scenarios:library.list')} selectionMode="none">
     <Table.Header><Table.Column id="name" isRowHeader>{t('scenarios:library.server')}</Table.Column><Table.Column id="connection">{t('scenarios:library.connection')}</Table.Column><Table.Column id="version">{t('scenarios:library.version')}</Table.Column><Table.Column id="updated">{t('scenarios:library.updatedAt')}</Table.Column><Table.Column id="actions" aria-label={t('scenarios:library.actions')}/></Table.Header>
     <Table.Body>{[...(page?.entries??[]),...(resource&&resource.kind===kind&&!page?.entries.some(item=>item.id===resource.id)?[resource]:[])].flatMap(item=>{
      const expanded=selected===item.id;
      const server=item.server??(resource?.id===item.id&&resource.data.kind==='server'?resource.data:undefined);
      const toggle=()=>{if(busy)return;if(expanded)closeResource();else if(!item.deleted)selectResource(item.id);};
      const row=<ExpandableTableRow key={item.id} id={item.id} textValue={item.name} className="shared-resource-row" expanded={expanded} onToggle={toggle}>
       <Table.Cell><div className="shared-resource-identity"><span className="shared-resource-avatar" aria-hidden="true"><Server size={18}/></span><div className="table-cell-stack shared-resource-caption"><strong>{item.name}</strong>{item.description&&<small title={item.description}>{item.description}</small>}{item.deleted&&<small>{t('scenarios:library.deletedSnapshot')}</small>}{!page?.entries.some(entry=>entry.id===item.id)&&<small>{t('scenarios:library.offPage')}</small>}</div></div></Table.Cell>
       <Table.Cell><div className="table-cell-stack shared-server-endpoint"><code>{server?.host??'—'}</code><div className="shared-server-transports">{server?.tcpPort!=null&&<Chip size="sm" variant="soft" color="accent"><Chip.Label>TCP <span className="mono">{server.tcpPort}</span></Chip.Label></Chip>}{server?.udpPort!=null&&<Chip size="sm" variant="soft" color="success"><Chip.Label>UDP <span className="mono">{server.udpPort}</span></Chip.Label></Chip>}</div></div></Table.Cell>
       <Table.Cell><Chip size="sm" variant="soft">v{item.revision}</Chip></Table.Cell><Table.Cell><time dateTime={item.updatedAt} className="shared-resource-updated">{formatTimestamp(item.updatedAt)}</time></Table.Cell>
       <Table.Cell><Button variant="tertiary" isIconOnly data-resource-toggle={item.id} isDisabled={busy} aria-label={t(expanded?'scenarios:library.collapseNamed':'scenarios:library.expandNamed',{name:item.name})} aria-expanded={expanded} aria-controls={expanded?panelId:undefined} onPress={toggle}>{expanded?<ChevronUp size={16}/>:<ChevronDown size={16}/>}</Button></Table.Cell>
      </ExpandableTableRow>;
      return expanded?[row,<Table.Row key={`detail-${item.id}`} id={`detail-${item.id}`} textValue={t('scenarios:library.editDetails',{name:item.name})} className="shared-resource-detail-row" isDisabled disabledBehavior="selection"><Table.Cell colSpan={5}><div id={panelId} className="shared-resource-row-panel"><ExpandedResourcePanel resourceId={item.id}/></div></Table.Cell></Table.Row>]:[row];
     })}</Table.Body>
    </Table.Content></Table.ScrollContainer><Table.Footer><PageNavigation label={t('scenarios:library.pagination')} page={offset/20} pageCount={Math.ceil((page?.total??0)/20)} onPageChange={page=>{pendingEditor.current=undefined;setState({offset:page*20,selected:undefined});}} summary={t('scenarios:library.total',{count:page?.total??0})} isDisabled={busy}/></Table.Footer></Table></div></ExpandedResourceContext.Provider><span className="shared-resource-list-help">{t('scenarios:library.toggleHint')}</span>{page?.total===0&&!resource&&<p className="hint">{t(kind==='server'?'scenarios:library.emptyServers':'scenarios:library.emptyScenarios')}</p>}</>}

   </ProjectToolTabs>
  </div>
  {inspecting&&!creating&&resource&&resource.id===selected&&<ViewStateScope key={resource.id} name={`inspector:${resource.id}`}><SharedResourceInspector adapter={adapter} resource={resource} dirtyProjects={dirtyProjects} onClose={()=>setInspecting(false)} onDeleted={()=>{const editors={...stateRef.current.editors};delete editors[resource.id];setInspecting(false);setState({selected:undefined,editors});refresh();}} onUpdated={onUpdated} onOpenProject={onOpenProject} onNotice={setNotice}/></ViewStateScope>}
 </main>;
}

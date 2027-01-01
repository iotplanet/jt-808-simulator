import {LabEditor} from './lab-editor';
import {LabLibrary} from './lab-library';
import {useProtocolLab,type Lab} from './use-protocol-lab';
import {dirty as labDirty} from './lab-documents';
import {Binary} from 'lucide-react';
import {DiagnosticDetails} from './diagnostic-details';
import {formatNumber,translate as t,message,LocalizedError,type LocalizedMessage} from './localization.ts';
import {diagnosticPresentation} from './diagnostic-presentation';
import {ViewStateStore} from './view-state-store';
import {WorkbenchLanguageProvider,useWorkbenchTranslation} from './localization-react';
import {ViewStateProvider,ViewStateScope,ViewScrollBoundary,useViewState} from './view-state';
import {Table} from '@heroui/react/table';
import {Chip} from '@heroui/react/chip';
import {Details,Button,Checkbox,Input,Label,Select,SelectOption} from './ui';
import {memo,useCallback,useEffect,useMemo,useRef,useState} from 'react';
import type {FormEvent,ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {ProjectDashboard} from './project-dashboard';
import {ProjectOverview} from './project-overview';
import {ProjectTreeStatus} from './project-tree-status';
import {useProjectTreeDrag} from './use-project-tree-drag';
import {Activity,LayoutDashboard,Braces,ChevronDown,FilePlus2,FileUp,FolderOpen,Library,Monitor,Pencil,Play,Radio,ArrowDownUp,Check,Square,Waypoints,X} from 'lucide-react';
import type {Capabilities,SharedResourceKind,Json,Profile,ProjectConfig,ProjectDetails,ProjectSummary,ResourceDocument,SimulatorError,ThemePreference} from './contracts';
import {HostError,hostError} from './contracts';
import {firstGroupRangeIssue} from './project-terminal-range';
import type {AccountConnection,AccountContext,Initialization,ProjectAdapter,UserWorkspaceSnapshot} from './project-contracts';
import {ProjectControls,draftOf,initialProject,selections,recordProjectControl,type ProjectControlReceipt,type ProjectDraft} from './project-state';
import {ThemeController,applyDocumentTheme} from './theme';
import type {ThemeAccent} from './theme-palette';
import {JsonView,Empty} from './components';
import {ProjectMonitor,ProjectHistory,type ProjectHistoryState} from './project-monitor';
import {PacketAnalysis} from './packet-analysis';
import {ProjectToolTabs} from './project-tool-tabs';
import {ProjectTerminalGroups} from './project-terminal-groups';
import {ProjectSceneReferences,ProjectSceneRules,type ProjectSceneReference} from './project-scene-help';
import {ProjectConnectionSettings} from './project-connection-settings';
import {ProjectExecutionSettings} from './project-execution-settings';
import {ProjectRetentionSettings} from './project-retention-settings';
import {ProjectAdvancedSettings} from './project-advanced-settings';
import {commonScenarioVersions} from './scenario-catalog';
import {createScenarioTemplate,newBlankScenario,newScenarioTemplate,templateErrors,type ScenarioTemplateDraft} from './scenario-authoring';
import {ScenarioAuthoringGuide,ScenarioTemplateForm} from './scenario-authoring-ui';
import {ProjectSceneWorkspace} from './project-scene-workspace';
import {SharedResourceLibrary,type ResourceLibraryState} from './shared-resource-library';
import {SharedResourcePicker} from './shared-resource-picker';
import {bindingFor,remapGroupBindings} from './shared-resource-state';
import {loginWithPreference,readLoginPreference} from './login-preference';
import {PageNavigation} from './page-navigation';
import './hero-ui.css';
import './projects.css';
import './workbench-scrollbars.css';
import {WorkbenchTitlebar} from './workbench-titlebar';
import {WorkspaceFailure} from './workspace-status';
import {WorkbenchStartup} from './workbench-startup';
import {ProjectActions} from './project-actions';
import {AccountMenu} from './account-menu';
import {AboutDialog} from './about-dialog';
import {WorkbenchDocks,useWorkbenchLayout,ProjectInspector,WorkspaceHelp,RunsTool,NotificationsTool} from './workbench-docks';
import {WorkbenchNotificationProvider,useWorkbenchNotifications,errorNotification,type NotificationKind} from './workbench-notifications';
import {Tabs} from '@heroui/react/tabs';
import {Modal} from '@heroui/react/modal';
import {Dropdown} from '@heroui/react/dropdown';
import {Alert} from '@heroui/react/alert';
import {projectSortOptions,readProjectTreePreferences,writeProjectTreePreferences,type ProjectSort} from './project-tree-preferences';

function useTheme(){const [theme,setTheme]=useState<ThemePreference>('dark');const controller=useRef<ThemeController|null>(null);
 const [accent,setAccent]=useState<ThemeAccent>('blue');
 useEffect(()=>{const c=new ThemeController({preference:async key=>localStorage.getItem(`jt808.${key}`),setPreference:async(key,value)=>localStorage.setItem(`jt808.${key}`,value)},window.matchMedia('(prefers-color-scheme: dark)'),(resolved,preference,accent)=>{applyDocumentTheme(resolved,preference,accent);setTheme(preference);setAccent(accent);});controller.current=c;void c.start();return()=>c.stop();},[]);
 // Storage can be blocked or full; the in-memory choice still takes effect.
 return {theme,accent,select:(v:ThemePreference)=>void controller.current?.select(v).catch(()=>{}),selectAccent:(v:ThemeAccent)=>void controller.current?.selectAccent(v).catch(()=>{})};
}
function ProjectDialog({children,onDismiss,error}:{children:ReactNode;onDismiss:()=>void;error?:SimulatorError|string}){
 const {t}=useWorkbenchTranslation();
 return <Modal.Backdrop isOpen onOpenChange={open=>{if(!open)onDismiss();}} className="project-modal-backdrop"><Modal.Container><Modal.Dialog className="project-dialog" aria-label={t('projects:actions')}>{error&&<Alert status="danger" role="alert"><Alert.Indicator/><Alert.Content><Alert.Title>{t('diagnostics:title')}</Alert.Title><Alert.Description>{typeof error==='string'?error:<DiagnosticDetails error={error} stateId="project-dialog-error"/>}</Alert.Description></Alert.Content></Alert>}{children}</Modal.Dialog></Modal.Container></Modal.Backdrop>;
}
export function ProjectApp({connection}:{connection:AccountConnection}){
 useWorkbenchTranslation();
 const [about,setAbout]=useState(false);
 const showAbout=useCallback(()=>setAbout(true),[]);
 useEffect(()=>{
  if(!connection.onAboutRequested)return;
  let disposed=false,stop:(()=>void)|undefined;
  void connection.onAboutRequested(()=>{if(!disposed)showAbout();}).then(unlisten=>{
   if(disposed)unlisten();else stop=unlisten;
  }).catch(error=>console.error('Could not listen for the About menu',error));
  return ()=>{disposed=true;stop?.();};
 },[connection,showAbout]);
 return <WorkbenchLanguageProvider>
  <ProjectAppContent connection={connection} onAbout={showAbout}/>
  {about&&<AboutDialog workspace={connection.workspace} save={connection.saveLicenses} openRepository={connection.openRepository} close={()=>setAbout(false)}/>}
 </WorkbenchLanguageProvider>;
}
function ProjectAppContent({connection,onAbout}:{connection:AccountConnection;onAbout:()=>void}){
 const {t}=useWorkbenchTranslation();
 const [account,setAccount]=useState<AccountContext|null>();
 const [initial,setInitial]=useState<Initialization>();
 const [error,setError]=useState<SimulatorError>();
 const [mode,setMode]=useState<'login'|'register'>('login');
 const [busy,setBusy]=useState(false);
 const [preference]=useState(readLoginPreference);
 const [username,setUsername]=useState(preference.username);
 const [password,setPassword]=useState('');
 const [remember,setRemember]=useState(preference.remember);
 const theme=useTheme();
 const [startupError,setStartupError]=useState<SimulatorError>();
 const [attempt,setAttempt]=useState(0);
 useEffect(()=>{
  let alive=true;
  async function initialize(){
   if(attempt>0)await connection.workspace?.retry();
   if(!alive)return;
   const [session,settings]=await Promise.all([connection.current(),connection.initialization()]);
   if(alive){setInitial(settings);setAccount(session);}
  }
  void initialize().catch(e=>{if(alive)setStartupError(hostError(e).detail);});
  return()=>{alive=false;};
 },[connection,attempt]);
 const retry=()=>{setStartupError(undefined);setAttempt(n=>n+1);};
 const submit=async(event:FormEvent)=>{
  event.preventDefault();if(busy)return;setBusy(true);setError(undefined);
  try{
   if(mode==='register')await connection.register(username,password);
   const result=await loginWithPreference(connection,username,password,remember);
   setAccount(result);setPassword('');
  }catch(e){setError(hostError(e).detail);}finally{setBusy(false);}
 };
 const expire=useCallback(()=>{setAccount(null);setMode('login');setError({category:'authentication',code:'session.expired',message:'Session expired; existing projects keep running.'});},[]);
 const signOut=useCallback(()=>{setAccount(null);setPassword('');setMode('login');setError(undefined);},[]);
 const selectMode=(next:'login'|'register')=>{if(next===mode)return;setMode(next);setPassword('');setError(undefined);};
 if(account)return <WorkbenchNotificationProvider key={account.generation}><SignedIn {...{connection,account,initial,theme,onAbout}} expired={expire} signedOut={signOut}/></WorkbenchNotificationProvider>;
 return <div className="project-auth"><WorkbenchTitlebar theme={theme.theme} onThemeChange={theme.select} accent={theme.accent} onAccentChange={theme.selectAccent}/><main className="project-auth-content">{startupError?<WorkspaceFailure connection={connection} error={startupError} retry={retry}/>:account===undefined?<WorkbenchStartup kind={connection.kind}/>:<form onSubmit={event=>void submit(event)}>
  <img src="/app.svg" width="36" height="36" alt=""/><h1>JT808 Simulator</h1><p>{t('shell:manager')} · {connection.kind==='web'?t('auth:serverExecution'):t('auth:localExecution')}</p>
   <div className="auth-tabs"><Button type="button" variant={mode==='login'?'primary':'ghost'} aria-pressed={mode==='login'} isDisabled={busy} onPress={()=>selectMode('login')}>{t('auth:login')}</Button>{initial?.registrationOpen&&<Button type="button" variant={mode==='register'?'primary':'ghost'} aria-pressed={mode==='register'} isDisabled={busy} onPress={()=>selectMode('register')}>{t('auth:register')}</Button>}</div>
   <Label>{t('auth:username')}<Input autoFocus name="username" autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)} disabled={busy} required maxLength={64}/></Label>
   <Label>{t('auth:password')}<Input name="password" type="password" autoComplete={mode==='login'?'current-password':'new-password'} value={password} onChange={e=>setPassword(e.target.value)} disabled={busy} required minLength={8}/></Label>
   <div className="auth-remember"><Checkbox label={t('auth:remember')} checked={remember} onChange={setRemember} disabled={busy}>{t('auth:remember')}</Checkbox>{remember&&<p className="hint">{t('auth:rememberHelp')}</p>}</div>
   {error&&<Alert status="danger" role="alert"><Alert.Indicator/><Alert.Content><Alert.Title>{diagnosticPresentation(error).message}</Alert.Title></Alert.Content></Alert>}
   <Button type="submit" size="md" className="primary" isDisabled={busy}>{busy?t('auth:wait'):mode==='login'?t('auth:signInWorkbench'):t('auth:registerAndSignIn')}</Button>
   {initial?.registrationOpen===false&&<p className="hint">{t('auth:registrationClosed')}</p>}
   <p className="hint">{t('auth:accountIsolation')}</p>
 </form>}</main></div>;
}
function SignedIn({connection,account,initial,theme,expired,signedOut,onAbout}:{connection:AccountConnection;onAbout:()=>void;account:AccountContext;initial?:Initialization;theme:ReturnType<typeof useTheme>;expired:()=>void;signedOut:()=>void}){
 const {t}=useWorkbenchTranslation();
 const adapter=useMemo(()=>connection.bind(account),[connection,account]);const [passwordOpen,setPasswordOpen]=useState(false);const [current,setCurrent]=useState('');const [next,setNext]=useState('');const [error,setError]=useState<SimulatorError>();
 const {notify,reportError}=useWorkbenchNotifications()!;
 useEffect(()=>{if(account.notice)notify('warning',message('notifications:accountNotice'),{detail:account.notice});},[account.notice,notify]);
 const onError=useCallback((e:unknown)=>{if(hostError(e).detail.category==='authentication')expired();},[expired]);
 return <><ProjectWorkbench {...{adapter,account,initial,theme,onError}} accountActions={guard=><AccountMenu onAbout={onAbout} username={account.session.user.username} onPassword={()=>guard(()=>{setError(undefined);setPasswordOpen(true);})} onLogout={()=>guard(()=>void connection.logout(account).then(()=>signedOut()).catch(e=>{if(hostError(e).detail.category==='authentication')signedOut();else reportError(e);}))}/>}/>{passwordOpen&&<ProjectDialog error={error} onDismiss={()=>setPasswordOpen(false)}><form onSubmit={event=>{event.preventDefault();void connection.changePassword(account,current,next).then(()=>signedOut()).catch(e=>{setError(hostError(e).detail);reportError(e,{showToast:false});});}}><h2>{t('auth:changePassword')}</h2><p>{t('auth:passwordEffect')}</p><Label>{t('auth:currentPassword')}<Input type="password" autoComplete="current-password" value={current} onChange={e=>setCurrent(e.target.value)} required/></Label><Label>{t('auth:newPassword')}<Input type="password" autoComplete="new-password" value={next} onChange={e=>setNext(e.target.value)} minLength={8} required/></Label><div className="project-toolbar"><Button type="button" onPress={()=>setPasswordOpen(false)}>{t('common:cancel')}</Button><Button type="submit" className="primary">{t('auth:changeAndSignIn')}</Button></div></form></ProjectDialog>}</>;
}
const nodes=[['overview',"shell:overview",FolderOpen],['config',"shell:configuration",Radio],['scenarios',"shell:scenes",Waypoints],['monitor',"shell:monitor",Activity],['history',"shell:history",Monitor]] as const;
type Node=(typeof nodes)[number][0];
interface ProjectTab {projectId:string;name:string;view:Node}
const configTools=[['terminals',"projects:tools.terminals"],['execution',"projects:tools.execution"],['advanced',"projects:tools.advanced"],['retention',"projects:tools.retention"]] as const;
type ConfigTool=(typeof configTools)[number][0];
const resourceTools=[['editor','projects:tools.edit'],['guide','projects:tools.guide'],['references','projects:tools.references'],['rules','projects:tools.rules']] as const;
type ResourceTool=(typeof resourceTools)[number][0];
interface ProjectPageState {configTool?:ConfigTool;groupEditor?:number|null;resourceTool?:ResourceTool;resourceEditor?:{name:string;content:string};resourceCreation?:ScenarioTemplateDraft;resourcePending?:boolean;history?:ProjectHistoryState}

function ProjectTabs({lab,tabs,selected,node,workspaceMode,dirty,onClose}:{lab:Lab;workspaceMode:WorkspaceMode;tabs:ProjectTab[];selected:string;node:Node;dirty:(id:string)=>boolean;onClose:(tab:ProjectTab)=>void}){
 useWorkbenchTranslation();
 const list=useRef<HTMLDivElement>(null);
 useEffect(()=>{const frame=requestAnimationFrame(()=>{const container=list.current?.parentElement,tab=list.current?.querySelector('[aria-selected="true"]');if(!container||!tab)return;const a=container.getBoundingClientRect(),b=tab.getBoundingClientRect();if(b.left<a.left)container.scrollLeft-=a.left-b.left;else if(b.right>a.right)container.scrollLeft+=b.right-a.right;});return()=>cancelAnimationFrame(frame);},[selected,node,tabs.length,workspaceMode,lab.doc?.key,lab.docs.length]);
 // HeroUI's secondary variant styles only a direct ListContainer child.
 return <Tabs.ListContainer className="project-tabs-container workspace-document-bar"><Tabs.List ref={list} className="editor-tabs project-tabs" aria-label={t('projects:openViews')}><Tabs.Tab id="home" className="project-tab project-library-tab" aria-label={t('shell:home')}><Tabs.Indicator/><LayoutDashboard size={15}/>{t('shell:home')}</Tabs.Tab><Tabs.Tab id="shared-resources" className="project-tab project-library-tab" aria-label={t('shell:library')}><Tabs.Indicator/><Library size={15}/>{t('shell:library')}</Tabs.Tab>{tabs.map(tab=>{
  const [,labelKey,Icon]=nodes.find(item=>item[0]===tab.view)!;const label=t(labelKey);const active=workspaceMode==='project'&&tab.projectId===selected&&tab.view===node;const title=`${tab.name} / ${label}`;
  return <Tabs.Tab key={`${tab.projectId}:${tab.view}`} id={`${tab.projectId}:${tab.view}`} className={`project-tab ${active?'selected':''}`} aria-label={title}>
   <Tabs.Separator/><Tabs.Indicator/><Icon size={15}/><span className="project-tab-name" title={title}>{tab.name}</span><span className="project-tab-divider">/</span><span>{label}</span>{dirty(tab.projectId)&&(tab.view==='overview'||tab.view==='config'||tab.view==='scenarios')&&<span className="tab-dirty" title={t('projects:unsavedDraft')}>●</span>}
   <Button variant="ghost" size="sm" isIconOnly className="project-tab-close" aria-label={t('projects:closeTab',{title})} title={t('projects:closeTabHelp')} onPress={()=>onClose(tab)}><X size={13}/></Button>
  </Tabs.Tab>;
 })}{lab.docs.map(d=>{
  const Icon=d.source.format==='hex'?Binary:Braces;
  return <Tabs.Tab key={d.key} id={d.key} className={'project-tab '+(workspaceMode==='lab'&&d===lab.doc?'selected':'')} aria-label={d.name}>
   <Tabs.Separator/><Tabs.Indicator/><Icon size={15}/><span className="project-tab-name" title={d.name}>{d.name}</span>
   {labDirty(d)&&<span className="tab-dirty" title={t('projects:unsavedDraft')}>●</span>}
   <Button variant="ghost" size="sm" isIconOnly className="project-tab-close" aria-label={t('projects:closeTab',{title:d.name})} onPress={()=>lab.close(d)}><X size={13}/></Button>
  </Tabs.Tab>;
 })}</Tabs.List></Tabs.ListContainer>;
}
type WorkspaceMode='home'|'library'|'project'|'lab';
const lifecycle:Record<string,string>={get accepted(){return t('shell:accepted');},get running(){return t('shell:states.running');},get stopping(){return t('shell:states.stopping');},get finished(){return t('shell:states.finished');}};
function ProjectWorkbench({adapter,account,initial,theme,onError,accountActions}:{adapter:ProjectAdapter;account:AccountContext;initial?:Initialization;theme:ReturnType<typeof useTheme>;onError:(e:unknown)=>void;accountActions:(guard:(proceed:()=>void)=>void)=>ReactNode}){
 useWorkbenchTranslation();
 const [viewStore]=useState(()=>new ViewStateStore());
 const [snapshot,setSnapshot]=useState<UserWorkspaceSnapshot>();const [projects,setProjects]=useState<ProjectSummary[]>([]);const [offset,setOffset]=useState(0);const [selected,setSelected]=useState('');const [checked,setChecked]=useState<string[]>([]);const [node,setNode]=useState<Node>('overview');const [drafts,setDrafts]=useState<Record<string,ProjectDraft>>({});
 const projectPageCount=snapshot?Math.max(1,Math.ceil(snapshot.totalProjects/50)):undefined;
 const showProjectPagination=projectPageCount===undefined?offset>0||projects.length===50:projectPageCount>1;
 useEffect(()=>{if(projectPageCount!==undefined&&offset>=(projectPageCount*50)){setOffset((projectPageCount-1)*50);setChecked([]);}},[projectPageCount,offset]);
 const [pageStates,setPageStates]=useState<Record<string,ProjectPageState>>({});const pageState=pageStates[selected]??{};
 const draftsRef=useRef(drafts);draftsRef.current=drafts;
 const [workspaceMode,setWorkspaceMode]=useState<WorkspaceMode>('home');const libraryMode=workspaceMode==='library';const projectMode=workspaceMode==='project';const [libraryState,setLibraryState]=useState<ResourceLibraryState>({});
 const patchLibrary=useCallback((patch:Partial<ResourceLibraryState>)=>setLibraryState(previous=>({...previous,...patch})),[]);
 const openLibrary=useCallback((resourceId?:string,kind?:SharedResourceKind)=>{if(resourceId||kind)setLibraryState(previous=>({...previous,selected:resourceId??(kind&&kind!==previous.kind?undefined:previous.selected),kind:kind??previous.kind}));setWorkspaceMode('library');},[]);
 const setPageState=useCallback((patch:Partial<ProjectPageState>)=>setPageStates(previous=>({...previous,[selected]:{...previous[selected],...patch}})),[selected]);
 const selectConfigTool=useCallback((configTool:ConfigTool)=>setPageState({configTool}),[setPageState]);
 const selectGroupEditor=useCallback((groupEditor:number|null)=>setPageState({groupEditor}),[setPageState]);
 const [detail,setDetail]=useState<ProjectDetails>();const [error,setError]=useState<SimulatorError>();const [busy,setBusy]=useState(false);const [connected,setConnected]=useState(false);const [capabilities,setCapabilities]=useState<Capabilities>();const [previews,setPreviews]=useState<Record<string,Json|undefined>>({});const [controlResults,setControlResults]=useState<Record<string,ProjectControlReceipt>>({});const [historicalRuns,setHistoricalRuns]=useState<Record<string,string|undefined>>({});
 const [tabs,setTabs]=useState<ProjectTab[]>([]);
 const preferenceScope=adapter.preferenceScope??adapter.scope;
 const {layout,setLayout}=useWorkbenchLayout(preferenceScope);
 const {items:notifications,clear:clearNotifications,notify,reportError}=useWorkbenchNotifications()!;
 const [readNotification,setReadNotification]=useState(0);
 const setNotice=useCallback((message:LocalizedMessage)=>notify('success',message),[notify]);
 useEffect(()=>{
  if(!error)return;
  const inDialog=createOpen||deleteOpen||claimOpen;
  const action=errorNotification(error).recovery&&selected?{label:message('projects:configureRecovery'),onPress:()=>{
   openProjectView({projectId:selected,name:draftsRef.current[selected]?.name??'',view:'config'});
   setPageStates(previous=>({...previous,[selected]:{...previous[selected],configTool:'execution'}}));
  }}:undefined;
  reportError(error,{showToast:!inDialog,action});
  // The toast owns global feedback; do not carry it into a later form dialog.
  if(!inDialog)setError(undefined);
 },[error,reportError]);
 const latestNotification=notifications.at(-1)?.id??0;
 useEffect(()=>{if(layout.bottom==='notifications')setReadNotification(latestNotification);},[layout.bottom,latestNotification]);
 const [treePreference]=useState(()=>readProjectTreePreferences(preferenceScope));
 const [sort,setSort]=useState<ProjectSort>(treePreference.value.sort);
 const [expandedProjects,setExpandedProjects]=useState<Set<string>>(()=>new Set(treePreference.value.expanded));
 const [renameTarget,setRenameTarget]=useState<string>();
 const [loadedListQuery,setLoadedListQuery]=useState('');
 const listRequest=useRef(0);
 const listQuery=useRef('');listQuery.current=`${offset}:${sort}`;
 useEffect(()=>writeProjectTreePreferences(preferenceScope,{sort,expanded:[...expandedProjects]}),[preferenceScope,sort,expandedProjects]);
 const expandProject=useCallback((id:string)=>setExpandedProjects(previous=>previous.has(id)?previous:new Set(previous).add(id)),[]);
 const toggleProject=(id:string)=>setExpandedProjects(previous=>{const next=new Set(previous);if(!next.delete(id))next.add(id);return next;});
 const [createOpen,setCreateOpen]=useState(false);const [newName,setNewName]=useState(t('projects:newName'));const [copyId,setCopyId]=useState('');const [deleteOpen,setDeleteOpen]=useState(false);const [claimOpen,setClaimOpen]=useState(false);const [former,setFormer]=useState('');const [claimNeeded,setClaimNeeded]=useState(initial?.legacy==='claimRequired'||initial?.legacy==='inProgress');
 const controls=useRef(new ProjectControls(adapter.scope));const alive=useRef(true);const choice=useRef(selected);choice.current=selected;
 useEffect(()=>()=>{alive.current=false;},[]);
 const handleError=useCallback((e:unknown)=>{if(!alive.current)return;setError(hostError(e).detail);onError(e);},[onError]);
 const perform=useCallback(async(work:()=>Promise<unknown>,notice?:LocalizedMessage,kind:NotificationKind='success')=>{setBusy(true);setError(undefined);try{await work();if(alive.current&&notice)notify(kind,notice);}catch(e){handleError(e);}finally{if(alive.current)setBusy(false);}},[handleError,notify]);
 const refresh=useCallback(async()=>{const query=`${offset}:${sort}`;if(query!==listQuery.current)return;const request=++listRequest.current;const [s,p]=await Promise.all([adapter.call('snapshot',{}),adapter.call('projectList',{offset,limit:50,sort})]);if(alive.current&&request===listRequest.current&&query===listQuery.current){setSnapshot(s);setProjects(p);setLoadedListQuery(query);}},[adapter,offset,sort]);
 useEffect(()=>{let stopped=false;let cancel=()=>{};let retry:ReturnType<typeof setTimeout>;async function attach(){try{const s=await adapter.call('snapshot',{});if(stopped)return;setSnapshot(s);setConnected(true);cancel=adapter.subscribe(s.cursor,e=>{if(!stopped){setSnapshot(e.snapshot);setConnected(true);}},e=>{if(stopped)return;setConnected(false);handleError(e);retry=setTimeout(attach,2000);});}catch(e){if(!stopped){handleError(e);setConnected(false);retry=setTimeout(attach,2000);}}}void attach();void adapter.call('capabilities',{}).then(c=>{if(!stopped)setCapabilities(c);}).catch(handleError);return()=>{stopped=true;cancel();clearTimeout(retry);};},[adapter,handleError]);
 useEffect(()=>{let cancelled=false;const request=++listRequest.current;void adapter.call('projectList',{offset,limit:50,sort}).then(p=>{if(!cancelled&&request===listRequest.current){setProjects(p);setLoadedListQuery(`${offset}:${sort}`);}}).catch(e=>{if(!cancelled&&request===listRequest.current)handleError(e);});return()=>{cancelled=true;};},[adapter,offset,sort,snapshot?.cursor,handleError]);
 useEffect(()=>{setDetail(undefined);if(!selected)return;let cancelled=false;void adapter.call('projectGet',{projectId:selected}).then(d=>{if(cancelled)return;setDetail(d);setDrafts(prev=>prev[selected]?prev:{...prev,[selected]:draftOf(d)});}).catch(handleError);return()=>{cancelled=true;};},[adapter,selected,handleError]);
 const project=projects.find(p=>p.id===selected)??(detail?.summary.id===selected?detail.summary:undefined);const draft=drafts[selected];const runId=historicalRuns[selected]??project?.activeRun?.id;
 useEffect(()=>{if(!project)return;setTabs(previous=>{let changed=false;const updated=previous.map(tab=>{if(tab.projectId===project.id&&tab.name!==project.name){changed=true;return {...tab,name:project.name};}return tab;});if(!updated.some(tab=>tab.projectId===project.id&&tab.view===node))return [...updated,{projectId:project.id,name:project.name,view:node}];return changed?updated:previous;});},[project?.id,project?.name,node]);
 const displayName=(id:string,fallback:string)=>drafts[id]?.name??fallback;
 const displayTabs=tabs.map(tab=>({...tab,name:displayName(tab.projectId,tab.name)}));
 const selectTab=useCallback((tab:ProjectTab)=>{setWorkspaceMode('project');setSelected(tab.projectId);setNode(tab.view);},[]);
 const openProjectView=useCallback((tab:ProjectTab)=>{expandProject(tab.projectId);selectTab(tab);},[expandProject,selectTab]);
 const lab=useProtocolLab(adapter,viewStore,()=>{
  setWorkspaceMode('lab');
  if(window.innerWidth<920)setLayout(value=>({...value,projects:false}));
 },()=>{
  if(workspaceMode!=='lab')return;
  const previous=tabs.find(tab=>tab.projectId===selected&&tab.view===node)??tabs.at(-1);if(previous)selectTab(previous);else setWorkspaceMode('home');
 },onError);
 useEffect(lab.cancelOpen,[workspaceMode,selected,node]);
 const guardRef=useRef(lab.exit);guardRef.current=lab.exit;
 useEffect(()=>adapter.guardClose?.(finish=>guardRef.current(finish)),[adapter]);
 const createProject=useCallback(()=>{setCopyId('');setNewName(t('projects:newName'));setCreateOpen(true);},[]);
 const openDashboardProject=useCallback((projectId:string,name:string,monitor:boolean)=>{if(monitor)setHistoricalRuns(previous=>({...previous,[projectId]:undefined}));openProjectView({projectId,name,view:monitor?'monitor':'overview'});},[openProjectView]);
 const renameProject=(p:ProjectSummary)=>{openProjectView({projectId:p.id,name:p.name,view:'overview'});setRenameTarget(p.id);};
 const manageScenarioResources=useCallback((reference?:string)=>{
  const content=reference?draft?.config.resources[reference]:undefined;
  setPageState({resourceTool:'editor',resourceCreation:undefined,...(reference&&content!==undefined?{resourceEditor:{name:reference,content}}:{})});
  setNode('scenarios');
 },[draft?.config.resources,setPageState]);
 const closeTab=(tab:ProjectTab)=>{viewStore.drop(['project',tab.projectId,tab.view]);
  setPageStates(previous=>{const state=previous[tab.projectId];if(!state)return previous;const reset=tab.view==='config'?{configTool:undefined,groupEditor:undefined}:tab.view==='scenarios'?{resourceTool:undefined,resourcePending:false}:tab.view==='history'?{history:undefined}:{};return {...previous,[tab.projectId]:{...state,...reset}};});
  if(tab.view==='monitor')setHistoricalRuns(previous=>({...previous,[tab.projectId]:undefined}));const index=tabs.findIndex(item=>item.projectId===tab.projectId&&item.view===tab.view);const remaining=tabs.filter((_,i)=>i!==index);setTabs(remaining);if(projectMode&&tab.projectId===selected&&tab.view===node){const nextTab=remaining[Math.min(index,remaining.length-1)];if(index===remaining.length&&lab.docs.length)lab.select(lab.docs[0]);else if(nextTab)selectTab(nextTab);else{setWorkspaceMode('home');setSelected('');}}};
 const update=useCallback((value:ProjectDraft)=>{setDrafts(prev=>({...prev,[selected]:{...value,dirty:true}}));setPreviews(previous=>({...previous,[selected]:undefined}));},[selected]);
 const save=()=>perform(async()=>{if(!draft)return;if(pageState.resourcePending)throw new LocalizedError('projects:invalidScenario');const invalid=Object.keys(draft.editorErrors??{});if(invalid.length)throw new LocalizedError(invalid.some(key=>key.startsWith('retention.'))?'projects:invalidRetention':invalid.some(key=>key.startsWith('advanced.')||key==='连接限制 JSON'||key==='随机生成 JSON')?'projects:invalidAdvanced':'projects:invalidConfiguration');const rangeIssue=firstGroupRangeIssue(draft.config.profile.groups);if(rangeIssue)throw new HostError({category:'configuration',code:'validation.groupRange',messageParams:{index:String(rangeIssue.index+1),name:draft.config.profile.groups[rangeIssue.index].name??'',reason:rangeIssue.diagnostic!.key,...Object.fromEntries(Object.entries(rangeIssue.diagnostic!.params??{}).map(([key,value])=>[key,String(value)]))},message:rangeIssue.message,path:`profile.groups[${rangeIssue.index}].${rangeIssue.field==='count'?'count':`range.${rangeIssue.field}`}`});const id=selected;const result=await adapter.call('projectSave',{projectId:id,expectedRevision:draft.baseRevision,name:draft.name,description:draft.description,config:draft.config});if(!alive.current)return;setDrafts(prev=>({...prev,[id]:draftOf(result)}));if(choice.current===id)setDetail(result);await refresh();},message('projects:savedNotice'));
 const ids=checked.length?checked:[selected].filter(Boolean);
 const selectionProjects=project&&!projects.some(item=>item.id===project.id)?[...projects,project]:projects;
 const selectionRunning=selectionProjects.some(p=>ids.includes(p.id)&&p.activeRun);
 const preview=previews[selected];
 const setPreview=(value:Json|undefined)=>setPreviews(previous=>({...previous,[selected]:value}));
 const start=()=>perform(async()=>{if(!ids.length)return;const epoch=(await adapter.call('projectRetention',{projectId:ids[0]})).controlEpoch;const result=await controls.current.start(adapter,selections(selectionProjects,ids),epoch);if(!alive.current)return;setControlResults(previous=>recordProjectControl(previous,'start',result));openProjectView({projectId:result.members[0]?.projectId??selected,name:selectionProjects.find(p=>p.id===result.members[0]?.projectId)?.name??project?.name??'',view:'monitor'});setHistoricalRuns(previous=>({...previous,[result.members[0]?.projectId??selected]:result.members[0]?.runId??undefined}));await refresh();},message('projects:startedNotice'));
 const stop=()=>perform(async()=>{if(!ids.length)return;const epoch=(await adapter.call('projectRetention',{projectId:ids[0]})).controlEpoch;const result=await controls.current.stop(adapter,ids,epoch);if(!alive.current)return;setControlResults(previous=>recordProjectControl(previous,'stop',result));await refresh();},message('projects:stoppingNotice'),'info');
 const importFile=()=>perform(async()=>{const file=await adapter.openFile();if(!file)return;const document=JSON.parse(file.content);const standaloneScenario=document.steps!==undefined&&document.documentType===undefined&&document.effectiveConfig===undefined;const result=await adapter.call('projectImport',{name:file.name.replace(/\.json$/,''),content:file.content,resources:file.resources??{},profile:standaloneScenario?draft?.config.profile??null:null});if(!alive.current)return;openProjectView({projectId:result.project.summary.id,name:result.project.summary.name,view:'overview'});setDrafts(prev=>({...prev,[result.project.summary.id]:draftOf(result.project)}));notify(result.warnings.length?'warning':'success',message(result.warnings.length?'notifications:importWarnings':'projects:importedNotice'),{title:message(result.warnings.length?'projects:importedWarnings':'projects:imported'),detail:result.warnings.join('\n')});await refresh();});
 const exportFile=()=>perform(async()=>{const exported=await adapter.call('projectExport',{projectId:selected});await adapter.saveFile('jt808-project.json',JSON.stringify(exported.document,null,2));notify(exported.warnings.length?'warning':'success',message(exported.warnings.length?'notifications:exportWarnings':'projects:exportedNotice'),{title:message(exported.warnings.length?'projects:exportedWarnings':'projects:exported'),detail:exported.warnings.join('\n')});});
 const reload=()=>perform(async()=>{const d=await adapter.call('projectGet',{projectId:selected});setDetail(d);setDrafts(prev=>({...prev,[selected]:draftOf(d)}));setPageState({resourceEditor:undefined,resourceCreation:undefined,groupEditor:null});},message('projects:reloaded'));
 useEffect(()=>{function key(event:KeyboardEvent){if(!projectMode||event.repeat||document.querySelector('[role=dialog],[role=listbox],[role=menu]'))return;if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'){event.preventDefault();if(!busy&&draft?.dirty)void save();}else if(event.altKey&&!event.metaKey&&!event.ctrlKey&&/^Digit[1-5]$/.test(event.code)){event.preventDefault();setNode(nodes[Number(event.code.at(-1))-1][0]);}}window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true);});
 const moveProject=(projectId:string,targetProjectId:string,placement:'before'|'after')=>void perform(async()=>{
  await adapter.call('projectMove',{projectId,targetProjectId,placement,fromSort:sort});
  if(!alive.current)return;
  setSort('manual');
  if(sort==='manual')await refresh();
 },message('projects:reordered'));
 const reorderDisabled=busy||loadedListQuery!==`${offset}:${sort}`;
 const treeDrag=useProjectTreeDrag({items:projects.map(p=>({id:p.id,name:displayName(p.id,p.name)})),query:`${offset}:${sort}`,disabled:reorderDisabled,onMove:moveProject});
 const moveProjectByKey=(id:string,direction:-1|1)=>{const index=projects.findIndex(p=>p.id===id),target=projects[index+direction];if(target)moveProject(id,target.id,direction<0?'before':'after');};
 const WorkspacePanel=selected?Tabs.Panel:'div';
 return <ViewStateProvider store={viewStore}><div className="workbench ide-shell project-shell"><WorkbenchTitlebar theme={theme.theme} onThemeChange={theme.select} accent={theme.accent} onAccentChange={theme.selectAccent} context={workspaceMode==='lab'?lab.doc?.name??t('lab:title'):projectMode?(draft?.name??project?.name??t('projects:loading')):libraryMode?t('shell:library'):t('shell:home')} projectActions={projectMode&&project&&<ProjectActions busy={busy||!draft} canSave={Boolean(draft?.dirty&&!pageState.resourcePending)} dirty={Boolean(draft?.dirty)} running={selectionRunning} selectionCount={checked.length} revision={project.revision} onSave={()=>void save()} onStart={()=>void start()} onStop={()=>void stop()} onPreview={()=>void perform(async()=>setPreview(await adapter.call('projectsPreview',{projects:selections(selectionProjects,ids)})))} onExport={()=>void exportFile()} onCopy={()=>{setCopyId(project.id);setNewName(t('projects:copyName',{name:project.name}));setCreateOpen(true);}} onDelete={()=>setDeleteOpen(true)}/>} actions={accountActions(lab.exit)}/>{lab.dialog}
 <WorkbenchDocks lab={<ViewStateScope name="lab-library"><LabLibrary lab={lab} capabilities={capabilities}/></ViewStateScope>} {...{layout,setLayout}} home={workspaceMode==='home'} library={libraryMode} onHome={()=>setWorkspaceMode('home')} onLibrary={()=>openLibrary()} unread={notifications.filter(item=>item.id>readNotification).length} right={layout.right==='inspector'?<ProjectInspector project={projectMode?project:undefined} draft={projectMode?draft:undefined} onOpen={view=>{if(project)openProjectView({projectId:project.id,name:project.name,view});}}/>:<WorkspaceHelp library={libraryMode}/>} bottom={layout.bottom==='runs'?<RunsTool projects={snapshot?.projects??[]} total={snapshot?.totalProjects??0} onOpen={p=>openDashboardProject(p.id,p.name,true)}/>:<NotificationsTool items={notifications} onClear={clearNotifications}/>} projects={<aside className="task-explorer project-explorer" aria-label={t('projects:explorer')}><div className="explorer-heading">{t('shell:projects')}<span>{formatNumber(snapshot?.totalProjects??projects.length)}</span><Dropdown><Button variant="ghost" isIconOnly isDisabled={busy} aria-label={t('projects:sort')} title={t('projects:sortTitle',{sort:t(projectSortOptions.find(([id])=>id===sort)![1])})}><ArrowDownUp size={15}/></Button><Dropdown.Popover><Dropdown.Menu aria-label={t('projects:sortBy')} onAction={key=>{setChecked([]);setOffset(0);setSort(key as ProjectSort);}}>{projectSortOptions.map(([id,label])=><Dropdown.Item key={id} id={id} textValue={t(label)}>{t(label)}{sort===id&&<Check size={14} aria-label={t('projects:currentSort')}/>}</Dropdown.Item>)}</Dropdown.Menu></Dropdown.Popover></Dropdown><Button variant="ghost" isIconOnly aria-label={t('projects:newProject')} onPress={()=>{setCopyId('');setNewName(t('projects:newName'));setCreateOpen(true);}}><FilePlus2 size={15}/></Button><Button variant="ghost" isIconOnly aria-label={t('projects:importProject')} onPress={()=>void importFile()}><FileUp size={15}/></Button></div>
 <div ref={treeDrag.rootRef} className={`project-tree ${treeDrag.source?'is-dragging':''}`} role="tree" aria-label={t('projects:myProjects')}>{projects.map(p=>{
  const expanded=expandedProjects.has(p.id);const current=projectMode&&selected===p.id;const name=displayName(p.id,p.name);
  return <div key={p.id} data-project-drop-id={p.id} className={`project-tree-branch ${current?'current-project':''} ${treeDrag.source?.id===p.id?'is-drag-source':''} ${treeDrag.target?.id===p.id?`is-drop-${treeDrag.target.edge}`:''}`}>
   <div className="project-tree-row">
    <Button variant="ghost" size="sm" isIconOnly className="project-tree-toggle" aria-label={t(expanded?'projects:collapseProject':'projects:expandProject',{name})} aria-expanded={expanded} aria-controls={`project-views-${p.id}`} onPress={()=>toggleProject(p.id)}><ChevronDown size={13} className={expanded?'':'tree-closed'}/></Button>
    <div role="treeitem" className="project-tree-title" draggable={false} onDragStart={event=>event.preventDefault()} aria-label={name} aria-expanded={expanded} aria-selected={current}><Button variant="ghost" aria-label={name} title={t('projects:treeHint',{name,revision:p.revision})} onPointerDown={event=>treeDrag.start(event,{id:p.id,name})} onKeyDown={event=>{if(event.key==='F2'){event.preventDefault();renameProject(p);}else if(event.altKey&&(event.key==='ArrowUp'||event.key==='ArrowDown')){event.preventDefault();if(!reorderDisabled)moveProjectByKey(p.id,event.key==='ArrowUp'?-1:1);}}} onPress={()=>openProjectView({projectId:p.id,name:p.name,view:'overview'})}><FolderOpen size={14}/><strong>{name}</strong>{drafts[p.id]?.dirty&&<span title={t('projects:hasDraft')}>●</span>}</Button><ProjectTreeStatus project={p} name={name}/></div><Button variant="ghost" size="sm" isIconOnly className="project-tree-rename" aria-label={t('projects:rename',{name})} title={t('projects:renameShortcut')} onPress={()=>renameProject(p)}><Pencil size={12}/></Button>
    <Checkbox variant="secondary" label={t('projects:select',{name})} checked={checked.includes(p.id)} onChange={selected=>setChecked(prev=>selected?[...prev,p.id]:prev.filter(id=>id!==p.id))}/>
   </div>
   <div id={`project-views-${p.id}`} role="group" aria-label={t('projects:viewGroup',{name})} className="project-tree-nodes" hidden={!expanded}>{expanded&&nodes.map(([id,label,Icon])=><Button key={id} aria-current={current&&node===id?'page':undefined} className={current&&node===id?'selected':''} variant={current&&node===id?'secondary':'ghost'} tone={current&&node===id?'accent':undefined} onPress={()=>selectTab({projectId:p.id,name:p.name,view:id})}><Icon size={13}/>{t(label)}</Button>)}</div>
  </div>;
 })}</div>{!projects.length&&<p className="explorer-empty">{t('projects:empty')}</p>}{showProjectPagination&&<div className="project-tree-pages"><PageNavigation label={t('projects:pagination')} compact page={offset/50} pageCount={projectPageCount} hasNext={projects.length===50} onPageChange={page=>{setChecked([]);setOffset(page*50);}}/></div>}{checked.length>0&&<div className="explorer-context" role="group" aria-label={t('projects:bulkActions')}><span>{t('shell:selectedCount',{count:checked.length})}</span><div className="project-toolbar"><Button variant="primary" tone="success" isDisabled={busy} onPress={()=>void start()}><Play size={12}/>{t('shell:start')}</Button><Button variant="danger" tone="danger" isDisabled={busy} onPress={()=>void stop()}><Square size={12}/>{t('shell:stop')}</Button></div></div>}</aside>}>
 <Tabs variant="secondary" className={`ide-editor ${projectMode&&node==='monitor'?'monitor-view':''}`} selectedKey={workspaceMode==='lab'?lab.doc?.key:workspaceMode==='home'?'home':libraryMode?'shared-resources':selected?`${selected}:${node}`:'home'} onSelectionChange={key=>{if(key==='home'){setWorkspaceMode('home');return;}if(key==='shared-resources'){setWorkspaceMode('library');return;}const message=lab.docs.find(d=>d.key===key);if(message){lab.select(message);return;}const tab=tabs.find(tab=>`${tab.projectId}:${tab.view}`===key);if(tab)selectTab(tab);}}><ProjectTabs {...{lab,selected,node,workspaceMode}} tabs={displayTabs} dirty={id=>Boolean(drafts[id]?.dirty)} onClose={closeTab}/>
 {claimNeeded&&<Alert status="accent" className="workspace-context-notice"><Alert.Indicator/><Alert.Content><Alert.Title>{t('projects:legacyFound')}</Alert.Title><Alert.Description>{t('projects:legacyHint')}</Alert.Description></Alert.Content><Button onPress={()=>setClaimOpen(true)}>{t('projects:claimLegacy')}</Button></Alert>}
 {controls.current.pending&&<Alert status="warning" className="workspace-context-notice"><Alert.Indicator/><Alert.Content><Alert.Title>{t('projects:pendingControl')}</Alert.Title><Alert.Description>{t('projects:retryHint')}</Alert.Description></Alert.Content><Button onPress={()=>void (controls.current.pending?.operation==='projectsStart'?start():stop())}>{t('projects:retry')}</Button><Button tone="warning" onPress={()=>{controls.current.pending=null;notify('info',message('projects:discarded'));}}>{t('projects:discardRetry')}</Button></Alert>}
 <Tabs.Panel id="home" className="project-workspace-panel" shouldForceMount hidden={workspaceMode!=='home'}><ProjectDashboard adapter={adapter} active={workspaceMode==='home'} onError={onError} onCreate={createProject} onLibrary={openLibrary} onProject={openDashboardProject}/></Tabs.Panel>
 <Tabs.Panel id="shared-resources" className="project-workspace-panel">{libraryMode&&<ViewStateScope name="library"><ViewScrollBoundary><SharedResourceLibrary onNotice={setNotice} adapter={adapter} state={libraryState} setState={patchLibrary} dirtyProjects={Object.keys(drafts).filter(id=>drafts[id].dirty)} onUpdated={updated=>{const clean=new Set(updated.filter(item=>!draftsRef.current[item.summary.id]?.dirty).map(item=>item.summary.id));setPageStates(previous=>Object.fromEntries(Object.entries(previous).map(([id,state])=>[id,clean.has(id)?{...state,resourceEditor:undefined,resourceCreation:undefined}:state])));setDrafts(previous=>{const next={...previous};for(const item of updated)if(!next[item.summary.id]?.dirty)next[item.summary.id]=draftOf(item);return next;});setPreviews({});void refresh().catch(handleError);}} onOpenProject={(projectId,name)=>openProjectView({projectId,name,view:'config'})}/></ViewScrollBoundary></ViewStateScope>}</Tabs.Panel>
 {workspaceMode==='lab'&&lab.doc&&<Tabs.Panel className="project-workspace-panel" key={lab.doc.key} id={lab.doc.key}>
  <ViewStateScope name="lab"><ViewStateScope name={lab.doc.key}><LabEditor lab={lab} doc={lab.doc}/></ViewStateScope></ViewStateScope>
 </Tabs.Panel>}
 {projectMode&&<ViewStateScope key={`${selected}:${node}`} name="project"><ViewStateScope name={selected}><ViewStateScope name={node}><WorkspacePanel id={`${selected}:${node}`} className="project-workspace-panel"><ViewStateScope key={node==='monitor'?runId:'page'} name={node==='monitor'?`run-page:${runId??''}`:'page'}><ViewScrollBoundary><main id="project-workspace" className="workspace-host project-main" data-view={node} aria-label={t(nodes.find(n=>n[0]===node)![1])}>{!project||!draft?<Empty>{t('projects:chooseOrCreate')}</Empty>:<>
 <div className="project-context"><div className="project-context-identity"><h1>{t(nodes.find(n=>n[0]===node)![1])}</h1><strong title={draft.name}>{draft.name}</strong></div><span className="project-revision" title={t('projects:draftRevision',{base:draft.baseRevision,latest:project.revision})}>{node==='monitor'?t('projects:latestRevision',{revision:project.revision,draft:draft.dirty?t('projects:dirtySuffix'):''}):t('projects:draftRevision',{base:draft.baseRevision,latest:project.revision})}</span>{node!=='monitor'&&project.activeRun&&<span className={project.activeRun.revision!==project.revision?'warning':''}>{t('projects:activeRevision',{revision:project.activeRun.revision})} · {lifecycle[project.activeRun.lifecycle]}</span>}</div>
 {node==='overview'&&<ProjectOverview key={selected} {...{adapter,project,draft,update,perform,busy}} focusName={renameTarget===selected} onNameFocused={()=>setRenameTarget(undefined)} onConfig={()=>setNode('config')} onReload={()=>void reload()}/>}
 {node==='config'&&<ProjectEditor key={selected} {...{adapter,draft,update}} onLibrary={openLibrary} onError={handleError} active={pageState.configTool??'terminals'} onSelect={selectConfigTool} groupIndex={pageState.groupEditor??null} onSelectGroup={selectGroupEditor} onManageScenarios={manageScenarioResources}/>}
 {node==='scenarios'&&<ProjectResources key={selected} {...{adapter,draft,update,perform,busy}} onSave={()=>void save()} onLibrary={openLibrary} onError={handleError} state={pageState} setState={setPageState}/>}
 {node==='monitor'&&<PacketAnalysis.Provider value={lab.analyze}><ProjectMonitor key={`${selected}:${runId??''}`} {...{adapter,runId,project,perform}} controlResult={controlResults[selected]} onError={handleError}/></PacketAnalysis.Provider>}
 {node==='history'&&<ProjectHistory key={selected} adapter={adapter} projectId={selected} perform={perform} state={pageState.history??{}} setState={history=>setPageState({history})} onError={handleError} onRun={id=>{setHistoricalRuns(previous=>({...previous,[selected]:id}));setNode('monitor');}}/>}
 {preview!==undefined&&<Details stateId="project-app:details:1" defaultOpen className="project-bottom" summary={<>{t('projects:preflightSaved')}</>} actions={<><Button onPress={()=>setPreview(undefined)}>{t('common:close')}</Button></>}><JsonView stateId="project-app:jsonview:2" value={preview}/></Details>}
 </>}</main></ViewScrollBoundary></ViewStateScope></WorkspacePanel></ViewStateScope></ViewStateScope></ViewStateScope>}</Tabs></WorkbenchDocks>
 {treeDrag.source&&createPortal(<div ref={treeDrag.previewRef} className="project-drag-preview" role="status"><FolderOpen size={16}/><div><strong>{treeDrag.source.name}</strong><small>{treeDrag.hint}</small></div></div>,document.body)}
 <footer className="ide-statusbar"><span className={connected?'success':'warning'}>{connected?t('projects:connected'):t('projects:reconnecting')}</span><span>{adapter.kind==='web'?t('projects:remoteExecution'):t('projects:localExecution')}</span><span>{account.session.user.username} · {t('projects:myProjects')}</span><span className="status-end">JT/T 808 · 2011 / 2013 / 2019</span></footer>
 {createOpen&&<ProjectDialog error={error} onDismiss={()=>{setCreateOpen(false);setError(undefined);}}><form onSubmit={event=>{event.preventDefault();void perform(async()=>{const d=copyId?await adapter.call('projectCopy',{projectId:copyId,name:newName}):await adapter.call('projectCreate',{name:newName,description:'',config:structuredClone(initialProject)});setDrafts(prev=>({...prev,[d.summary.id]:draftOf(d)}));openProjectView({projectId:d.summary.id,name:d.summary.name,view:'config'});setCreateOpen(false);await refresh();});}}><h2>{copyId?t('shell:copyProject'):t('projects:newProject')}</h2><Label>{t('projects:projectName')}<Input autoFocus aria-label={t('projects:projectName')} value={newName} onChange={e=>setNewName(e.target.value)} required/></Label><div className="project-toolbar"><Button type="button" onPress={()=>{setCreateOpen(false);setError(undefined);}}>{t('common:cancel')}</Button><Button type="submit" className="primary" isDisabled={busy}>{copyId?t('projects:createCopy'):t('projects:createProject')}</Button></div></form></ProjectDialog>}
 {deleteOpen&&<ProjectDialog error={error} onDismiss={()=>{setDeleteOpen(false);setError(undefined);}}><h2>{t('common:delete')}{project?.name}</h2><p>{t('projects:deleteHint')}</p><div className="project-toolbar"><Button onPress={()=>{setDeleteOpen(false);setError(undefined);}}>{t('common:cancel')}</Button><Button className="danger" isDisabled={busy} onPress={()=>void perform(async()=>{await adapter.call('projectDelete',{projectId:selected});viewStore.drop(['project',selected]);setDeleteOpen(false);setExpandedProjects(previous=>{const next=new Set(previous);next.delete(selected);return next;});setTabs(previous=>previous.filter(tab=>tab.projectId!==selected));setPageStates(previous=>{const next={...previous};delete next[selected];return next;});setHistoricalRuns(previous=>{const next={...previous};delete next[selected];return next;});setSelected('');setWorkspaceMode('home');setChecked(prev=>prev.filter(id=>id!==selected));setDrafts(prev=>{const next={...prev};delete next[selected];return next;});await refresh();})}>{t('shell:deleteProject')}</Button></div></ProjectDialog>}
 {claimOpen&&<ProjectDialog error={error} onDismiss={()=>{setClaimOpen(false);setError(undefined);}}><h2>{t('projects:claimWorkspace')}</h2><p>{t('projects:claimHint')}</p>{adapter.kind==='web'&&<Label>{t('projects:formerPassword')}<Input type="password" value={former} onChange={e=>setFormer(e.target.value)}/></Label>}<div className="project-toolbar"><Button onPress={()=>{setClaimOpen(false);setError(undefined);}}>{t('common:cancel')}</Button><Button className="primary" isDisabled={busy} onPress={()=>void perform(async()=>{const receipt=await adapter.call('legacyClaim',adapter.kind==='web'?{formerPassword:former}:{});setFormer('');setClaimOpen(false);setClaimNeeded(false);setPreview(receipt);await refresh();})}>{t('projects:claimToAccount')}</Button></div></ProjectDialog>}
 </div></ViewStateProvider>;
}
const ProjectEditor=memo(function ProjectEditor({adapter,draft,update,active,onSelect,groupIndex,onSelectGroup,onManageScenarios,onLibrary,onError}:{adapter:ProjectAdapter;onLibrary:(resourceId?:string,kind?:SharedResourceKind)=>void;onError:(error:unknown)=>void;draft:ProjectDraft;onManageScenarios:(reference?:string)=>void;update:(draft:ProjectDraft)=>void;active:ConfigTool;onSelect:(tool:ConfigTool)=>void;groupIndex:number|null;onSelectGroup:(index:number|null)=>void}){
 useWorkbenchTranslation();
 const config=draft.config;const profile=config.profile;
 const onConfig=(config:ProjectConfig)=>update({...draft,config});

 return <div className="project-editor"><ProjectToolTabs label={t('projects:configTools')} stateId="project-config" tabs={configTools.map(([id,key])=>[id,t(key)] as const)} active={active} onSelect={onSelect} invalid={Object.keys(draft.editorErrors??{}).flatMap(key=>key.startsWith('retention.')?['retention' as const]:['advanced' as const])}>
 {active==='terminals'&&<><div className="project-settings-intro"><span className="project-settings-description">{t('projects:projectDefaultsHelp')}</span><Chip size="sm" variant="soft">{t('projects:projectSettings')}</Chip></div>
 <ProjectConnectionSettings {...{adapter,config,onLibrary,onError,onManageScenarios}} onConfigChange={onConfig}/>

 <ProjectTerminalGroups {...{adapter,config,onLibrary,onError}} onConfigChange={onConfig} resources={config.resources} onManageScenarios={onManageScenarios} profile={profile} selectedIndex={groupIndex} onSelect={onSelectGroup} onChange={groups=>onConfig(remapGroupBindings(config,groups))}/>
 </>}
 {active==='execution'&&<ProjectExecutionSettings config={config} onConfigChange={onConfig} onManageScenarios={onManageScenarios}/>}
 {active==='advanced'&&<ProjectAdvancedSettings draft={draft} onChange={update} onExecution={()=>onSelect('execution')}/>}
 {active==='retention'&&<ProjectRetentionSettings draft={draft} onChange={update}/>}
 </ProjectToolTabs></div>;
});
function ProjectResources({adapter,draft,update,perform,state,setState,onLibrary,onError,busy,onSave}:{busy:boolean;onSave:()=>void;onLibrary:(resourceId?:string,kind?:SharedResourceKind)=>void;onError:(error:unknown)=>void;adapter:ProjectAdapter;draft:ProjectDraft;update:(d:ProjectDraft)=>void;perform:(work:()=>Promise<unknown>,message?:LocalizedMessage)=>Promise<void>;state:ProjectPageState;setState:(patch:Partial<ProjectPageState>)=>void}){
 useWorkbenchTranslation();
 const first=Object.keys(draft.config.resources)[0]??'scenarios/main.json';
 const {name,content}=state.resourceEditor??draft.resourceDraft??{name:first,content:draft.config.resources[first]??''};
 const active=state.resourceTool??'editor';
 const edit=(name:string,content:string)=>setState({resourceEditor:{name,content}});
 const select=(name:string)=>setState({resourceTool:'editor',resourceCreation:undefined,resourceEditor:{name,content:draft.config.resources[name]??''}});
 const apply=(name:string,content:string)=>{if(bindingFor(draft.config,{type:'scenario',path:name})){onError(new Error(t('projects:referencedReadOnly')));return;}edit(name,content);update({...draft,resourceDraft:{name,content},config:{...draft.config,resources:{...draft.config.resources,[name]:content}}});};
 const beginTemplate=()=>setState({resourceTool:'editor',resourceCreation:newScenarioTemplate(draft.config.resources)});
 const create=()=>{
  const resourceEditor=newBlankScenario(draft.config.resources);
  update({...draft,resourceDraft:resourceEditor,config:{...draft.config,resources:{...draft.config.resources,[resourceEditor.name]:resourceEditor.content}}});
  setState({resourceTool:'editor',resourceCreation:undefined,resourceEditor});
 };
 const guide=()=>setState({resourceTool:'guide'});
 const createResource=()=>{
  const options=state.resourceCreation;if(!options)return;
  const errors=templateErrors(options,draft.config.resources,commonScenarioVersions(draft.config.profile.groups));if(errors.length)return;
  const content=createScenarioTemplate(options),resourceEditor={name:options.path,content};
  update({...draft,resourceDraft:resourceEditor,config:{...draft.config,resources:{...draft.config.resources,[options.path]:content},profile:options.useCommon?{...draft.config.profile,scenario:options.path}:draft.config.profile}});
  setState({resourceCreation:undefined,resourceTool:'editor',resourceEditor});
 };
 const references:ProjectSceneReference[]=[{kind:'common',name:t('projects:commonScenario'),reference:draft.config.profile.scenario??'',inherited:false},...draft.config.profile.groups.map((group,index)=>({kind:'group' as const,name:t('projects:groupReference',{index:index+1,name:group.name??group.version}),reference:group.scenario??draft.config.profile.scenario??'',inherited:group.scenario===undefined})),...(draft.config.execution.recovery.source==='scenario'?[{kind:'recovery' as const,name:t('projects:safeRecovery'),reference:draft.config.execution.recovery.reference,inherited:false}]:[])];
 const onReferenceChange=(config:ProjectConfig,path=name)=>{setState({resourceEditor:{name:path,content:config.resources[path]??''}});update({...draft,config});};
 const copy=()=>{
  const stem=name.replace(/\.json$/i,'')||'scenarios/main';let path=`${stem}-copy.json`;
  for(let n=2;Object.hasOwn(draft.config.resources,path);n++)path=`${stem}-copy-${n}.json`;
  apply(path,content);
 };
 const remove=()=>{const resources={...draft.config.resources};delete resources[name];const next=Object.keys(resources)[0]??'scenarios/main.json';const resourceEditor={name:next,content:resources[next]??''};setState({resourceEditor});update({...draft,resourceDraft:resourceEditor,config:{...draft.config,resources}});};
 return <section className={`project-resources${active==='editor'&&!state.resourceCreation?' is-scene-editor':''}`}><ProjectToolTabs className="project-resource-tools" label={t('projects:sceneTools')} stateId="project-resources" tabs={resourceTools.map(([id,key])=>[id,t(key)] as const)} active={active} onSelect={resourceTool=>setState({resourceTool})} context={active==='editor'&&!state.resourceCreation&&<div className="project-scene-top-actions" inert={busy||state.resourcePending}><Button size="sm" variant="primary" onPress={create}><FilePlus2 size={14}/>{t('projects:newScenario')}</Button><Button size="sm" variant="secondary" onPress={beginTemplate}>{t('projects:fromTemplate')}</Button><SharedResourcePicker {...{adapter,onLibrary,onError}} config={draft.config} kind="scenario" triggerLabel={t('projects:referenceShared')} showActions={false} target={{type:'scenario',path:name}} onChange={(config,target)=>onReferenceChange(config,target?.type==='scenario'?target.path:name)}/></div>}>
 {active==='editor'&&<>{state.resourceCreation?<ScenarioTemplateForm value={state.resourceCreation} onChange={resourceCreation=>setState({resourceCreation})} resources={draft.config.resources} versions={commonScenarioVersions(draft.config.profile.groups)} onCreate={createResource} onCancel={()=>setState({resourceCreation:undefined})} onGuide={guide}/>:<ProjectSceneWorkspace {...{adapter,name,content,busy,onSave,onLibrary,onError}} config={draft.config} dirty={draft.dirty} pending={Boolean(state.resourcePending)} uses={references.filter(row=>row.reference===name).length} onSelect={select} onChange={content=>apply(name,content)} onEditPath={name=>edit(name,content)} onApply={()=>apply(name,content)} onCopy={copy} onRemove={remove} onCreate={create} onGuide={guide} onPendingChange={resourcePending=>setState({resourcePending})} onConfigChange={onReferenceChange} onImport={()=>void perform(async()=>{const file=await adapter.openFile();if(file)apply(name,file.content);})} onExport={()=>void perform(()=>adapter.saveFile(name.split('/').pop()??'scenario.json',content))}/>}</>}
 {active==='guide'&&<ScenarioAuthoringGuide onCreate={beginTemplate}/>}
 {active==='references'&&<ProjectSceneReferences config={draft.config} references={references} onSelect={select}/>}
 {active==='rules'&&<ProjectSceneRules onGuide={guide}/>}
 </ProjectToolTabs></section>;
}

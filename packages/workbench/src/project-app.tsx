import {ViewStateStore} from './view-state-store';
import {ViewStateProvider,ViewStateScope,ViewScrollBoundary,useViewState} from './view-state';
import {Table} from '@heroui/react/table';
import {Details,Button,Checkbox,Input,Label,Select,SelectOption} from './ui';
import {memo,useCallback,useEffect,useMemo,useRef,useState} from 'react';
import type {FormEvent,ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {ProjectDashboard} from './project-dashboard';
import {ProjectOverview} from './project-overview';
import {ProjectTreeStatus} from './project-tree-status';
import {useProjectTreeDrag} from './use-project-tree-drag';
import {Activity,LayoutDashboard,Braces,ChevronDown,FilePlus2,FileUp,FolderOpen,Library,LogOut,Monitor,Pencil,Play,Radio,ArrowDownUp,Check,Square,Waypoints,X} from 'lucide-react';
import type {Capabilities,SharedResourceKind,HostAdapter,Json,Profile,ProjectConfig,ProjectDetails,ProjectSummary,ResourceDocument,SimulatorError,ThemePreference} from './contracts';
import {hostError} from './contracts';
import type {AccountConnection,AccountContext,Initialization,ProjectAdapter,UserWorkspaceSnapshot} from './project-contracts';
import {ProjectControls,draftOf,initialProject,selections,recordProjectControl,type ProjectControlReceipt,type ProjectDraft} from './project-state';
import {ThemeController,applyDocumentTheme} from './theme';
import {JsonEditor,JsonView,Empty} from './components';
import {ProjectMonitor,ProjectHistory,useProjectTask,type ProjectHistoryState} from './project-monitor';
import {CodecWorkspace,type CodecDraft} from './workspace-codec';
import {projectCodecAdapter} from './project-monitor';
import {ProjectToolTabs} from './project-tool-tabs';
import {ProjectTerminalGroups} from './project-terminal-groups';
import {BuiltinScenarioGuide} from './scenario-picker';
import {ProjectConnectionSettings} from './project-connection-settings';
import {commonScenarioVersions,resolveScenario,scenarioChoices} from './scenario-catalog';
import {createScenarioTemplate,newBlankScenario,newScenarioTemplate,templateErrors,type ScenarioTemplateDraft} from './scenario-authoring';
import {ScenarioAuthoringGuide,ScenarioTemplateForm,ScenarioTextDiagnostics} from './scenario-authoring-ui';
import {ScenarioEditor} from './scenario-editor';
import {SharedResourceLibrary,type ResourceLibraryState} from './shared-resource-library';
import {SharedResourcePicker} from './shared-resource-picker';
import {bindingFor,remapGroupBindings} from './shared-resource-state';
import {loginWithPreference,readLoginPreference} from './login-preference';
import {PageNavigation} from './page-navigation';
import './hero-ui.css';
import './projects.css';
import './workbench-scrollbars.css';
import {WorkbenchTitlebar} from './workbench-titlebar';
import {ProjectActions} from './project-actions';
import {WorkbenchDocks,useWorkbenchLayout,ProjectInspector,WorkspaceHelp,RunsTool,NotificationsTool} from './workbench-docks';
import {WorkbenchNotificationProvider,useWorkbenchNotifications,errorNotification,type NotificationKind} from './workbench-notifications';
import {Tabs} from '@heroui/react/tabs';
import {Modal} from '@heroui/react/modal';
import {Dropdown} from '@heroui/react/dropdown';
import {Alert} from '@heroui/react/alert';
import {projectSortOptions,readProjectTreePreferences,writeProjectTreePreferences,type ProjectSort} from './project-tree-preferences';

function useTheme(){const [theme,setTheme]=useState<ThemePreference>('dark');const controller=useRef<ThemeController|null>(null);
 useEffect(()=>{const c=new ThemeController({preference:async key=>localStorage.getItem(`jt808.${key}`),setPreference:async(key,value)=>localStorage.setItem(`jt808.${key}`,value)},window.matchMedia('(prefers-color-scheme: dark)'),(resolved,preference)=>{applyDocumentTheme(resolved,preference);setTheme(preference);});controller.current=c;void c.start();return()=>c.stop();},[]);
 return {theme,select:(v:ThemePreference)=>void controller.current?.select(v)};
}
function ProjectDialog({children,onDismiss,error}:{children:ReactNode;onDismiss:()=>void;error?:string}){
 return <Modal.Backdrop isOpen onOpenChange={open=>{if(!open)onDismiss();}} className="project-modal-backdrop"><Modal.Container><Modal.Dialog className="project-dialog" aria-label="项目操作">{error&&<Alert status="danger" role="alert"><Alert.Indicator/><Alert.Content><Alert.Title>操作未完成</Alert.Title><Alert.Description>{error}</Alert.Description></Alert.Content></Alert>}{children}</Modal.Dialog></Modal.Container></Modal.Backdrop>;
}
export function ProjectApp({connection}:{connection:AccountConnection}){
 const [account,setAccount]=useState<AccountContext|null>();
 const [initial,setInitial]=useState<Initialization>();
 const [error,setError]=useState('');
 const [mode,setMode]=useState<'login'|'register'>('login');
 const [busy,setBusy]=useState(false);
 const [preference]=useState(readLoginPreference);
 const [username,setUsername]=useState(preference.username);
 const [password,setPassword]=useState('');
 const [remember,setRemember]=useState(preference.remember);
 const theme=useTheme();
 useEffect(()=>{let alive=true;void Promise.all([connection.current(),connection.initialization()]).then(([a,i])=>{if(alive){setAccount(a);setInitial(i);}}).catch(e=>{if(alive){setAccount(null);setError(hostError(e).message);}});return()=>{alive=false;};},[connection]);
 const submit=async(event:FormEvent)=>{
  event.preventDefault();if(busy)return;setBusy(true);setError('');
  try{
   if(mode==='register')await connection.register(username,password);
   const result=await loginWithPreference(connection,username,password,remember);
   setAccount(result);setPassword('');
  }catch(e){setError(hostError(e).message);}finally{setBusy(false);}
 };
 const expire=useCallback(()=>{setAccount(null);setMode('login');setError('会话已失效，请重新登录。已经运行的项目继续执行。');},[]);
 const signOut=useCallback(()=>{setAccount(null);setPassword('');setMode('login');setError('');},[]);
 const selectMode=(next:'login'|'register')=>{if(next===mode)return;setMode(next);setPassword('');setError('');};
 if(account)return <WorkbenchNotificationProvider key={account.generation}><SignedIn {...{connection,account,initial,theme}} expired={expire} signedOut={signOut}/></WorkbenchNotificationProvider>;
 return <div className="project-auth"><WorkbenchTitlebar theme={theme.theme} onThemeChange={theme.select}/><main className="project-auth-content"><form onSubmit={event=>void submit(event)}>
  <Waypoints size={30}/><h1>JT808 Simulator</h1><p>模拟终端管理器 · {connection.kind==='web'?'服务器执行':'本机执行'}</p>
  {account===undefined?<p>正在连接执行端…</p>:<>
   <div className="auth-tabs"><Button type="button" variant={mode==='login'?'primary':'ghost'} aria-pressed={mode==='login'} isDisabled={busy} onPress={()=>selectMode('login')}>登录</Button>{initial?.registrationOpen&&<Button type="button" variant={mode==='register'?'primary':'ghost'} aria-pressed={mode==='register'} isDisabled={busy} onPress={()=>selectMode('register')}>注册账号</Button>}</div>
   <Label>用户名<Input autoFocus name="username" autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)} disabled={busy} required maxLength={64}/></Label>
   <Label>密码<Input name="password" type="password" autoComplete={mode==='login'?'current-password':'new-password'} value={password} onChange={e=>setPassword(e.target.value)} disabled={busy} required minLength={8}/></Label>
   <div className="auth-remember"><Checkbox label="保持登录（30 天）" checked={remember} onChange={setRemember} disabled={busy}>保持登录（30 天）</Checkbox>{remember&&<p className="hint">下次打开自动登录；退出登录或修改密码后失效。请仅在自己的设备上开启。</p>}</div>
   {error&&<Alert status="danger" role="alert"><Alert.Indicator/><Alert.Content><Alert.Title>{error}</Alert.Title></Alert.Content></Alert>}
   <Button type="submit" size="md" className="primary" isDisabled={busy}>{busy?'请稍候…':mode==='login'?'登录工作台':'注册并登录'}</Button>
   {!initial?.registrationOpen&&<p className="hint">注册由执行端关闭。请使用已有账号，或在宿主本机通过维护命令创建账号。</p>}
   <p className="hint">每个账号管理自己的项目。退出登录和关闭页面不停止运行。</p>
  </>}
 </form></main></div>;
}
function SignedIn({connection,account,initial,theme,expired,signedOut}:{connection:AccountConnection;account:AccountContext;initial?:Initialization;theme:ReturnType<typeof useTheme>;expired:()=>void;signedOut:()=>void}){
 const adapter=useMemo(()=>connection.bind(account),[connection,account]);const [passwordOpen,setPasswordOpen]=useState(false);const [current,setCurrent]=useState('');const [next,setNext]=useState('');const [error,setError]=useState('');
 const {notify,reportError}=useWorkbenchNotifications()!;
 useEffect(()=>{if(account.notice)notify('warning',account.notice);},[account.notice,notify]);
 const onError=useCallback((e:unknown)=>{if(hostError(e).detail.category==='authentication')expired();},[expired]);
 return <><ProjectWorkbench {...{adapter,account,initial,theme,onError}} accountActions={<Dropdown><Button variant="ghost" className="account-name-button" title={`账号：${account.session.user.username}`}><span>{account.session.user.username}</span><ChevronDown size={12}/></Button><Dropdown.Popover placement="bottom end"><Dropdown.Menu aria-label="账号菜单" onAction={key=>{if(key==='password'){setError('');setPasswordOpen(true);}else if(key==='logout')void connection.logout(account).then(()=>signedOut()).catch(e=>{if(hostError(e).detail.category==='authentication')signedOut();else reportError(e);});}}><Dropdown.Item id="password" textValue="修改密码"><Pencil size={15}/>修改密码</Dropdown.Item><Dropdown.Item id="logout" textValue="退出登录"><LogOut size={15} className="text-warning-soft-foreground"/><Label className="text-warning-soft-foreground">退出登录</Label></Dropdown.Item></Dropdown.Menu></Dropdown.Popover></Dropdown>}/>{passwordOpen&&<ProjectDialog error={error} onDismiss={()=>setPasswordOpen(false)}><form onSubmit={event=>{event.preventDefault();void connection.changePassword(account,current,next).then(()=>signedOut()).catch(e=>{setError(hostError(e).message);reportError(e,{showToast:false});});}}><h2>修改密码</h2><p>成功后所有旧会话退出；项目继续运行。</p><Label>当前密码<Input type="password" autoComplete="current-password" value={current} onChange={e=>setCurrent(e.target.value)} required/></Label><Label>新密码<Input type="password" autoComplete="new-password" value={next} onChange={e=>setNext(e.target.value)} minLength={8} required/></Label><div className="project-toolbar"><Button type="button" onPress={()=>setPasswordOpen(false)}>取消</Button><Button type="submit" className="primary">修改并重新登录</Button></div></form></ProjectDialog>}</>;
}
const nodes=[['overview','项目概览',FolderOpen],['config','终端配置',Radio],['scenarios','场景资源',Waypoints],['monitor','终端监控',Activity],['history','运行历史',Monitor],['codec','报文工作台',Braces]] as const;
type Node=(typeof nodes)[number][0];
interface ProjectTab {projectId:string;name:string;view:Node}
const configTools=[['terminals','终端与连接'],['execution','运行与恢复'],['advanced','连接与生成'],['retention','观测保留'],['reference','参考对照']] as const;
type ConfigTool=(typeof configTools)[number][0];
const resourceTools=[['editor','资源编辑'],['guide','编写指南'],['references','场景引用'],['rules','内置与规则']] as const;
type ResourceTool=(typeof resourceTools)[number][0];
interface ProjectPageState {configTool?:ConfigTool;groupEditor?:number|null;resourceTool?:ResourceTool;resourceEditor?:{name:string;content:string};resourceCreation?:ScenarioTemplateDraft;resourcePending?:boolean;history?:ProjectHistoryState}

function ProjectTabs({tabs,selected,node,workspaceMode,dirty,onClose}:{workspaceMode:WorkspaceMode;tabs:ProjectTab[];selected:string;node:Node;dirty:(id:string)=>boolean;onClose:(tab:ProjectTab)=>void}){
 const list=useRef<HTMLDivElement>(null);
 useEffect(()=>{const frame=requestAnimationFrame(()=>{const container=list.current?.parentElement,tab=list.current?.querySelector('[aria-selected="true"]');if(!container||!tab)return;const a=container.getBoundingClientRect(),b=tab.getBoundingClientRect();if(b.left<a.left)container.scrollLeft-=a.left-b.left;else if(b.right>a.right)container.scrollLeft+=b.right-a.right;});return()=>cancelAnimationFrame(frame);},[selected,node,tabs.length,workspaceMode]);
 // HeroUI's secondary variant styles only a direct ListContainer child.
 return <Tabs.ListContainer className="project-tabs-container workspace-document-bar"><Tabs.List ref={list} className="editor-tabs project-tabs" aria-label="已打开的项目视图"><Tabs.Tab id="home" className="project-tab project-library-tab" aria-label="首页仪表盘"><Tabs.Indicator/><LayoutDashboard size={15}/>首页仪表盘</Tabs.Tab><Tabs.Tab id="shared-resources" className="project-tab project-library-tab" aria-label="公共资源"><Tabs.Indicator/><Library size={15}/>公共资源</Tabs.Tab>{tabs.map(tab=>{
  const [,label,Icon]=nodes.find(item=>item[0]===tab.view)!;const active=workspaceMode==='project'&&tab.projectId===selected&&tab.view===node;const title=`${tab.name} / ${label}`;
  return <Tabs.Tab key={`${tab.projectId}:${tab.view}`} id={`${tab.projectId}:${tab.view}`} className={`project-tab ${active?'selected':''}`} aria-label={title}>
   <Tabs.Separator/><Tabs.Indicator/><Icon size={15}/><span className="project-tab-name" title={title}>{tab.name}</span><span className="project-tab-divider">/</span><span>{label}</span>{dirty(tab.projectId)&&(tab.view==='overview'||tab.view==='config'||tab.view==='scenarios')&&<span className="tab-dirty" title="未保存草稿">●</span>}
   <Button variant="ghost" size="sm" isIconOnly className="project-tab-close" aria-label={`关闭标签：${title}`} title="关闭标签，保留项目和草稿" onPress={()=>onClose(tab)}><X size={13}/></Button>
  </Tabs.Tab>;
 })}</Tabs.List></Tabs.ListContainer>;
}
type WorkspaceMode='home'|'library'|'project';
const lifecycle:Record<string,string>={accepted:'已接受',running:'运行中',stopping:'停止中',finished:'已结束'};
function ProjectWorkbench({adapter,account,initial,theme,onError,accountActions}:{adapter:ProjectAdapter;account:AccountContext;initial?:Initialization;theme:ReturnType<typeof useTheme>;onError:(e:unknown)=>void;accountActions:ReactNode}){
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
 const [codecDrafts,setCodecDrafts]=useState<Record<string,CodecDraft>>({});
 const [detail,setDetail]=useState<ProjectDetails>();const [error,setError]=useState<SimulatorError>();const [busy,setBusy]=useState(false);const [connected,setConnected]=useState(false);const [capabilities,setCapabilities]=useState<Capabilities>();const [previews,setPreviews]=useState<Record<string,Json|undefined>>({});const [controlResults,setControlResults]=useState<Record<string,ProjectControlReceipt>>({});const [historicalRuns,setHistoricalRuns]=useState<Record<string,string|undefined>>({});
 const [tabs,setTabs]=useState<ProjectTab[]>([]);
 const preferenceScope=adapter.preferenceScope??adapter.scope;
 const {layout,setLayout}=useWorkbenchLayout(preferenceScope);
 const {items:notifications,clear:clearNotifications,notify,reportError}=useWorkbenchNotifications()!;
 const [readNotification,setReadNotification]=useState(0);
 const setNotice=useCallback((message:string)=>notify('success',message),[notify]);
 useEffect(()=>{
  if(!error)return;
  const inDialog=createOpen||deleteOpen||claimOpen;
  const action=errorNotification(error).recovery&&selected?{label:'配置恢复入口',onPress:()=>{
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
 const [createOpen,setCreateOpen]=useState(false);const [newName,setNewName]=useState('新项目');const [copyId,setCopyId]=useState('');const [deleteOpen,setDeleteOpen]=useState(false);const [claimOpen,setClaimOpen]=useState(false);const [former,setFormer]=useState('');const [claimNeeded,setClaimNeeded]=useState(initial?.legacy==='claimRequired'||initial?.legacy==='inProgress');
 const controls=useRef(new ProjectControls(adapter.scope));const alive=useRef(true);const choice=useRef(selected);choice.current=selected;
 useEffect(()=>()=>{alive.current=false;},[]);
 const handleError=useCallback((e:unknown)=>{if(!alive.current)return;setError(hostError(e).detail);onError(e);},[onError]);
 const perform=useCallback(async(work:()=>Promise<unknown>,message?:string,kind:NotificationKind='success')=>{setBusy(true);setError(undefined);try{await work();if(alive.current&&message)notify(kind,message);}catch(e){handleError(e);}finally{if(alive.current)setBusy(false);}},[handleError,notify]);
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
 const createProject=useCallback(()=>{setCopyId('');setNewName('新项目');setCreateOpen(true);},[]);
 const openDashboardProject=useCallback((projectId:string,name:string,monitor:boolean)=>{if(monitor)setHistoricalRuns(previous=>({...previous,[projectId]:undefined}));openProjectView({projectId,name,view:monitor?'monitor':'overview'});},[openProjectView]);
 const renameProject=(p:ProjectSummary)=>{openProjectView({projectId:p.id,name:p.name,view:'overview'});setRenameTarget(p.id);};
 const manageScenarioResources=useCallback((reference?:string)=>{
  const content=reference?draft?.config.resources[reference]:undefined;
  setPageState({resourceTool:'editor',resourceCreation:undefined,...(reference&&content!==undefined?{resourceEditor:{name:reference,content}}:{})});
  setNode('scenarios');
 },[draft?.config.resources,setPageState]);
 const closeTab=(tab:ProjectTab)=>{viewStore.drop(['project',tab.projectId,tab.view]);
  setPageStates(previous=>{const state=previous[tab.projectId];if(!state)return previous;const reset=tab.view==='config'?{configTool:undefined,groupEditor:undefined}:tab.view==='scenarios'?{resourceTool:undefined,resourcePending:false}:tab.view==='history'?{history:undefined}:{};return {...previous,[tab.projectId]:{...state,...reset}};});
  if(tab.view==='monitor')setHistoricalRuns(previous=>({...previous,[tab.projectId]:undefined}));const index=tabs.findIndex(item=>item.projectId===tab.projectId&&item.view===tab.view);const remaining=tabs.filter((_,i)=>i!==index);setTabs(remaining);if(projectMode&&tab.projectId===selected&&tab.view===node){const nextTab=remaining[Math.min(index,remaining.length-1)];if(nextTab)selectTab(nextTab);else{setWorkspaceMode('home');setSelected('');}}};
 const update=useCallback((value:ProjectDraft)=>{setDrafts(prev=>({...prev,[selected]:{...value,dirty:true}}));setPreviews(previous=>({...previous,[selected]:undefined}));},[selected]);
 const updateCodec=useCallback((value:CodecDraft)=>setCodecDrafts(prev=>({...prev,[selected]:value})),[selected]);
 const save=()=>perform(async()=>{if(!draft)return;if(pageState.resourcePending)throw new Error('场景表单有未完成输入，请先修正或还原。');if(Object.keys(draft.editorErrors??{}).length)throw new Error('配置 JSON 尚未完整，请先修正连接限制、随机生成或参考设置。');const id=selected;const result=await adapter.call('projectSave',{projectId:id,expectedRevision:draft.baseRevision,name:draft.name,description:draft.description,config:draft.config});if(!alive.current)return;setDrafts(prev=>({...prev,[id]:draftOf(result)}));if(choice.current===id)setDetail(result);await refresh();},'已保存新修订。活动运行继续使用接受时的快照。');
 const ids=checked.length?checked:[selected].filter(Boolean);
 const selectionProjects=project&&!projects.some(item=>item.id===project.id)?[...projects,project]:projects;
 const selectionRunning=selectionProjects.some(p=>ids.includes(p.id)&&p.activeRun);
 const preview=previews[selected];
 const setPreview=(value:Json|undefined)=>setPreviews(previous=>({...previous,[selected]:value}));
 const start=()=>perform(async()=>{if(!ids.length)return;const epoch=(await adapter.call('projectRetention',{projectId:ids[0]})).controlEpoch;const result=await controls.current.start(adapter,selections(selectionProjects,ids),epoch);if(!alive.current)return;setControlResults(previous=>recordProjectControl(previous,'start',result));openProjectView({projectId:result.members[0]?.projectId??selected,name:selectionProjects.find(p=>p.id===result.members[0]?.projectId)?.name??project?.name??'',view:'monitor'});setHistoricalRuns(previous=>({...previous,[result.members[0]?.projectId??selected]:result.members[0]?.runId??undefined}));await refresh();},'整组已接受。各项目的连接和执行结果独立记录。');
 const stop=()=>perform(async()=>{if(!ids.length)return;const epoch=(await adapter.call('projectRetention',{projectId:ids[0]})).controlEpoch;const result=await controls.current.stop(adapter,ids,epoch);if(!alive.current)return;setControlResults(previous=>recordProjectControl(previous,'stop',result));await refresh();},'停止意图已提交，正在回收端点。','info');
 const importFile=()=>perform(async()=>{const file=await adapter.openFile();if(!file)return;const document=JSON.parse(file.content);const standaloneScenario=document.steps!==undefined&&document.documentType===undefined&&document.effectiveConfig===undefined;const result=await adapter.call('projectImport',{name:file.name.replace(/\.json$/,''),content:file.content,resources:file.resources??{},profile:standaloneScenario?draft?.config.profile??null:null});if(!alive.current)return;openProjectView({projectId:result.project.summary.id,name:result.project.summary.name,view:'overview'});setDrafts(prev=>({...prev,[result.project.summary.id]:draftOf(result.project)}));notify(result.warnings.length?'warning':'success',result.warnings.join('\n')||'已导入为停止的独立项目。',{title:result.warnings.length?'导入完成，请留意兼容提示':'导入完成'});await refresh();});
 const exportFile=()=>perform(async()=>{const exported=await adapter.call('projectExport',{projectId:selected});await adapter.saveFile('jt808-project.json',JSON.stringify(exported.document,null,2));notify(exported.warnings.length?'warning':'success',exported.warnings.join('\n')||'项目交换文件已导出。',{title:exported.warnings.length?'导出完成，请留意兼容提示':'导出完成'});});
 const reload=()=>perform(async()=>{const d=await adapter.call('projectGet',{projectId:selected});setDetail(d);setDrafts(prev=>({...prev,[selected]:draftOf(d)}));setPageState({resourceEditor:undefined,resourceCreation:undefined,groupEditor:null});},'已重新载入最新修订。');
 useEffect(()=>{function key(event:KeyboardEvent){if(!projectMode||event.repeat||document.querySelector('[role=dialog],[role=listbox],[role=menu]'))return;if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='s'){event.preventDefault();if(!busy&&draft?.dirty)void save();}else if(event.altKey&&!event.metaKey&&!event.ctrlKey&&/^Digit[1-6]$/.test(event.code)){event.preventDefault();setNode(nodes[Number(event.code.at(-1))-1][0]);}}window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true);});
 const moveProject=(projectId:string,targetProjectId:string,placement:'before'|'after')=>void perform(async()=>{
  await adapter.call('projectMove',{projectId,targetProjectId,placement,fromSort:sort});
  if(!alive.current)return;
  setSort('manual');
  if(sort==='manual')await refresh();
 },'项目顺序已保存 · 手动排序');
 const reorderDisabled=busy||loadedListQuery!==`${offset}:${sort}`;
 const treeDrag=useProjectTreeDrag({items:projects.map(p=>({id:p.id,name:displayName(p.id,p.name)})),query:`${offset}:${sort}`,disabled:reorderDisabled,onMove:moveProject});
 const moveProjectByKey=(id:string,direction:-1|1)=>{const index=projects.findIndex(p=>p.id===id),target=projects[index+direction];if(target)moveProject(id,target.id,direction<0?'before':'after');};
 const WorkspacePanel=selected?Tabs.Panel:'div';
 return <ViewStateProvider store={viewStore}><div className="workbench ide-shell project-shell"><WorkbenchTitlebar theme={theme.theme} onThemeChange={theme.select} context={projectMode?(draft?.name??project?.name??'正在读取项目…'):libraryMode?'公共资源':'首页仪表盘'} projectActions={projectMode&&project&&<ProjectActions busy={busy||!draft} canSave={Boolean(draft?.dirty&&!pageState.resourcePending)} dirty={Boolean(draft?.dirty)} running={selectionRunning} selectionCount={checked.length} revision={project.revision} onSave={()=>void save()} onStart={()=>void start()} onStop={()=>void stop()} onPreview={()=>void perform(async()=>setPreview(await adapter.call('projectsPreview',{projects:selections(selectionProjects,ids)})))} onExport={()=>void exportFile()} onCopy={()=>{setCopyId(project.id);setNewName(`${project.name} 副本`);setCreateOpen(true);}} onDelete={()=>setDeleteOpen(true)}/>} actions={accountActions}/>
 <WorkbenchDocks {...{layout,setLayout}} home={workspaceMode==='home'} library={libraryMode} onHome={()=>setWorkspaceMode('home')} onLibrary={()=>openLibrary()} unread={notifications.filter(item=>item.id>readNotification).length} right={layout.right==='inspector'?<ProjectInspector project={projectMode?project:undefined} draft={projectMode?draft:undefined} onOpen={view=>{if(project)openProjectView({projectId:project.id,name:project.name,view});}}/>:<WorkspaceHelp library={libraryMode}/>} bottom={layout.bottom==='runs'?<RunsTool projects={snapshot?.projects??[]} total={snapshot?.totalProjects??0} onOpen={p=>openDashboardProject(p.id,p.name,true)}/>:<NotificationsTool items={notifications} onClear={clearNotifications}/>} projects={<aside className="task-explorer project-explorer" aria-label="项目资源管理器"><div className="explorer-heading">项目 <span>{snapshot?.totalProjects??projects.length}</span><Dropdown><Button variant="ghost" isIconOnly isDisabled={busy} aria-label="项目排序" title={`项目排序：${projectSortOptions.find(([id])=>id===sort)?.[1]}`}><ArrowDownUp size={15}/></Button><Dropdown.Popover><Dropdown.Menu aria-label="项目排序方式" onAction={key=>{setChecked([]);setOffset(0);setSort(key as ProjectSort);}}>{projectSortOptions.map(([id,label])=><Dropdown.Item key={id} id={id} textValue={label}>{label}{sort===id&&<Check size={14} aria-label="当前排序"/>}</Dropdown.Item>)}</Dropdown.Menu></Dropdown.Popover></Dropdown><Button variant="ghost" isIconOnly aria-label="新建项目" onPress={()=>{setCopyId('');setNewName('新项目');setCreateOpen(true);}}><FilePlus2 size={15}/></Button><Button variant="ghost" isIconOnly aria-label="导入项目" onPress={()=>void importFile()}><FileUp size={15}/></Button></div>
 <div ref={treeDrag.rootRef} className={`project-tree ${treeDrag.source?'is-dragging':''}`} role="tree" aria-label="本人项目">{projects.map(p=>{
  const expanded=expandedProjects.has(p.id);const current=projectMode&&selected===p.id;const name=displayName(p.id,p.name);
  return <div key={p.id} data-project-drop-id={p.id} className={`project-tree-branch ${current?'current-project':''} ${treeDrag.source?.id===p.id?'is-drag-source':''} ${treeDrag.target?.id===p.id?`is-drop-${treeDrag.target.edge}`:''}`}>
   <div className="project-tree-row">
    <Button variant="ghost" size="sm" isIconOnly className="project-tree-toggle" aria-label={`${expanded?'收起':'展开'}项目 ${name}`} aria-expanded={expanded} aria-controls={`project-views-${p.id}`} onPress={()=>toggleProject(p.id)}><ChevronDown size={13} className={expanded?'':'tree-closed'}/></Button>
    <div role="treeitem" className="project-tree-title" draggable={false} onDragStart={event=>event.preventDefault()} aria-label={name} aria-expanded={expanded} aria-selected={current}><Button variant="ghost" aria-label={name} title={`${name} · 已保存配置 r${p.revision} · 拖动调整项目顺序；Alt+↑ / ↓ 上移、下移`} onPointerDown={event=>treeDrag.start(event,{id:p.id,name})} onKeyDown={event=>{if(event.key==='F2'){event.preventDefault();renameProject(p);}else if(event.altKey&&(event.key==='ArrowUp'||event.key==='ArrowDown')){event.preventDefault();if(!reorderDisabled)moveProjectByKey(p.id,event.key==='ArrowUp'?-1:1);}}} onPress={()=>openProjectView({projectId:p.id,name:p.name,view:'overview'})}><FolderOpen size={14}/><strong>{name}</strong>{drafts[p.id]?.dirty&&<span title="有未保存草稿">●</span>}</Button><ProjectTreeStatus project={p} name={name}/></div><Button variant="ghost" size="sm" isIconOnly className="project-tree-rename" aria-label={`重命名项目 ${name}`} title="重命名项目（F2）" onPress={()=>renameProject(p)}><Pencil size={12}/></Button>
    <Checkbox variant="secondary" label={`选中项目 ${name}`} checked={checked.includes(p.id)} onChange={selected=>setChecked(prev=>selected?[...prev,p.id]:prev.filter(id=>id!==p.id))}/>
   </div>
   <div id={`project-views-${p.id}`} role="group" aria-label={`${name} 的项目视图`} className="project-tree-nodes" hidden={!expanded}>{expanded&&nodes.map(([id,label,Icon])=><Button key={id} aria-current={current&&node===id?'page':undefined} className={current&&node===id?'selected':''} variant={current&&node===id?'secondary':'ghost'} onPress={()=>selectTab({projectId:p.id,name:p.name,view:id})}><Icon size={13}/>{label}</Button>)}</div>
  </div>;
 })}</div>{!projects.length&&<p className="explorer-empty">创建或导入项目，将终端、场景和监控保存在一起。</p>}{showProjectPagination&&<div className="project-tree-pages"><PageNavigation label="项目列表分页" compact page={offset/50} pageCount={projectPageCount} hasNext={projects.length===50} onPageChange={page=>{setChecked([]);setOffset(page*50);}}/></div>}{checked.length>0&&<div className="explorer-context" role="group" aria-label="已选项目批量操作"><span>已选 {checked.length} 个项目</span><div className="project-toolbar"><Button variant="primary" tone="success" isDisabled={busy} onPress={()=>void start()}><Play size={12}/>启动</Button><Button variant="danger" tone="danger" isDisabled={busy} onPress={()=>void stop()}><Square size={12}/>停止</Button></div></div>}</aside>}>
 <Tabs variant="secondary" className={`ide-editor ${projectMode&&node==='monitor'?'monitor-view':''}`} selectedKey={workspaceMode==='home'?'home':libraryMode?'shared-resources':selected?`${selected}:${node}`:'home'} onSelectionChange={key=>{if(key==='home'){setWorkspaceMode('home');return;}if(key==='shared-resources'){setWorkspaceMode('library');return;}const tab=tabs.find(tab=>`${tab.projectId}:${tab.view}`===key);if(tab)selectTab(tab);}}><ProjectTabs {...{selected,node,workspaceMode}} tabs={displayTabs} dirty={id=>Boolean(drafts[id]?.dirty)} onClose={closeTab}/>
 {claimNeeded&&<Alert status="accent" className="workspace-context-notice"><Alert.Indicator/><Alert.Content><Alert.Title>发现待认领的旧工作区</Alert.Title><Alert.Description>普通注册不会自动获得旧项目。</Alert.Description></Alert.Content><Button onPress={()=>setClaimOpen(true)}>认领旧数据</Button></Alert>}
 {controls.current.pending&&<Alert status="warning" className="workspace-context-notice"><Alert.Indicator/><Alert.Content><Alert.Title>上次控制结果尚未确认</Alert.Title><Alert.Description>重试将使用同一请求及原修订。</Alert.Description></Alert.Content><Button onPress={()=>void (controls.current.pending?.operation==='projectsStart'?start():stop())}>重试原请求</Button><Button tone="warning" onPress={()=>{controls.current.pending=null;notify('info','已放弃本地重试；已接受的运行仍可在项目中查看。');}}>放弃重试</Button></Alert>}
 <Tabs.Panel id="home" className="project-workspace-panel" shouldForceMount hidden={workspaceMode!=='home'}><ProjectDashboard adapter={adapter} active={workspaceMode==='home'} onError={onError} onCreate={createProject} onLibrary={openLibrary} onProject={openDashboardProject}/></Tabs.Panel>
 <Tabs.Panel id="shared-resources" className="project-workspace-panel">{libraryMode&&<ViewStateScope name="library"><ViewScrollBoundary><SharedResourceLibrary onNotice={setNotice} adapter={adapter} state={libraryState} setState={patchLibrary} dirtyProjects={Object.keys(drafts).filter(id=>drafts[id].dirty)} onUpdated={updated=>{const clean=new Set(updated.filter(item=>!draftsRef.current[item.summary.id]?.dirty).map(item=>item.summary.id));setPageStates(previous=>Object.fromEntries(Object.entries(previous).map(([id,state])=>[id,clean.has(id)?{...state,resourceEditor:undefined,resourceCreation:undefined}:state])));setDrafts(previous=>{const next={...previous};for(const item of updated)if(!next[item.summary.id]?.dirty)next[item.summary.id]=draftOf(item);return next;});setPreviews({});void refresh().catch(handleError);}} onOpenProject={(projectId,name)=>openProjectView({projectId,name,view:'config'})}/></ViewScrollBoundary></ViewStateScope>}</Tabs.Panel>
 {projectMode&&<ViewStateScope key={`${selected}:${node}`} name="project"><ViewStateScope name={selected}><ViewStateScope name={node}><WorkspacePanel id={`${selected}:${node}`} className="project-workspace-panel"><ViewStateScope key={node==='monitor'?runId:'page'} name={node==='monitor'?`run-page:${runId??''}`:'page'}><ViewScrollBoundary><main id="project-workspace" className="workspace-host project-main" data-view={node} aria-label={nodes.find(n=>n[0]===node)?.[1]}>{!project||!draft?<Empty>从左侧选择项目，或新建一个模拟终端项目。</Empty>:<>
 <div className="project-context"><div className="project-context-identity"><h1>{nodes.find(n=>n[0]===node)?.[1]}</h1><strong title={draft.name}>{draft.name}</strong></div><span className="project-revision" title={`草稿基于 r${draft.baseRevision} · 最新 r${project.revision}`}>{node==='monitor'?`最新 r${project.revision}${draft.dirty?' · 草稿未保存':''}`:<>草稿基于 r{draft.baseRevision} · 最新 r{project.revision}</>}</span>{node!=='monitor'&&project.activeRun&&<span className={project.activeRun.revision!==project.revision?'warning':''}>活动 r{project.activeRun.revision} · {lifecycle[project.activeRun.lifecycle]}</span>}</div>
 {node==='overview'&&<ProjectOverview key={selected} {...{adapter,project,draft,update,perform,busy}} focusName={renameTarget===selected} onNameFocused={()=>setRenameTarget(undefined)} onConfig={()=>setNode('config')} onReload={()=>void reload()}/>}
 {node==='config'&&<ProjectEditor key={selected} {...{adapter,draft,update}} onLibrary={openLibrary} onError={handleError} active={pageState.configTool??'terminals'} onSelect={selectConfigTool} groupIndex={pageState.groupEditor??null} onSelectGroup={selectGroupEditor} onManageScenarios={manageScenarioResources}/>}
 {node==='scenarios'&&<ProjectResources key={selected} {...{adapter,draft,update,perform}} onLibrary={openLibrary} onError={handleError} state={pageState} setState={setPageState}/>}
 {node==='monitor'&&<ProjectMonitor key={`${selected}:${runId??''}`} {...{adapter,runId,project,perform}} controlResult={controlResults[selected]} onError={handleError}/>}
 {node==='history'&&<ProjectHistory key={selected} adapter={adapter} projectId={selected} perform={perform} state={pageState.history??{}} setState={history=>setPageState({history})} onError={handleError} onRun={id=>{setHistoricalRuns(previous=>({...previous,[selected]:id}));setNode('monitor');}}/>}
 {node==='codec'&&<ProjectCodec key={selected} {...{adapter,project,runId,perform,busy}} onError={handleError} initialDraft={codecDrafts[selected]} onDraftChange={updateCodec} capabilities={capabilities?{...capabilities,reference:{...capabilities.reference,enabled:Boolean(draft.config.reference&&typeof draft.config.reference==='object'&&'enabled'in draft.config.reference&&draft.config.reference.enabled)}}:undefined}/>}
 {preview!==undefined&&<Details defaultOpen className="project-bottom" summary={<>运行预检 · 使用已保存修订 </>} actions={<><Button onPress={()=>setPreview(undefined)}>关闭</Button></>}><JsonView value={preview}/></Details>}
 </>}</main></ViewScrollBoundary></ViewStateScope></WorkspacePanel></ViewStateScope></ViewStateScope></ViewStateScope>}</Tabs></WorkbenchDocks>
 {treeDrag.source&&createPortal(<div ref={treeDrag.previewRef} className="project-drag-preview" role="status"><FolderOpen size={16}/><div><strong>{treeDrag.source.name}</strong><small>{treeDrag.hint}</small></div></div>,document.body)}
 <footer className="ide-statusbar"><span className={connected?'success':'warning'}>{connected?'执行端已连接':'重新连接中'}</span><span>{adapter.kind==='web'?'服务器执行 · 127.0.0.1 指服务器':'本机 Rust 执行'}</span><span>{account.session.user.username} · 本人项目</span><span className="status-end">JT/T 808 · 2011 / 2013 / 2019</span></footer>
 {createOpen&&<ProjectDialog error={error?`${error.category} · ${error.message}`:undefined} onDismiss={()=>{setCreateOpen(false);setError(undefined);}}><form onSubmit={event=>{event.preventDefault();void perform(async()=>{const d=copyId?await adapter.call('projectCopy',{projectId:copyId,name:newName}):await adapter.call('projectCreate',{name:newName,description:'',config:structuredClone(initialProject)});setDrafts(prev=>({...prev,[d.summary.id]:draftOf(d)}));openProjectView({projectId:d.summary.id,name:d.summary.name,view:'config'});setCreateOpen(false);await refresh();});}}><h2>{copyId?'复制项目':'新建项目'}</h2><Label>项目名称<Input autoFocus aria-label="项目名称" value={newName} onChange={e=>setNewName(e.target.value)} required/></Label><div className="project-toolbar"><Button type="button" onPress={()=>{setCreateOpen(false);setError(undefined);}}>取消</Button><Button type="submit" className="primary" isDisabled={busy}>{copyId?'创建副本':'创建项目'}</Button></div></form></ProjectDialog>}
 {deleteOpen&&<ProjectDialog error={error?`${error.category} · ${error.message}`:undefined} onDismiss={()=>{setDeleteOpen(false);setError(undefined);}}><h2>删除 {project?.name}</h2><p>删除项目及其关联配置和历史。存在活动运行时会拒绝删除。</p><div className="project-toolbar"><Button onPress={()=>{setDeleteOpen(false);setError(undefined);}}>取消</Button><Button className="danger" isDisabled={busy} onPress={()=>void perform(async()=>{await adapter.call('projectDelete',{projectId:selected});viewStore.drop(['project',selected]);setDeleteOpen(false);setExpandedProjects(previous=>{const next=new Set(previous);next.delete(selected);return next;});setTabs(previous=>previous.filter(tab=>tab.projectId!==selected));setPageStates(previous=>{const next={...previous};delete next[selected];return next;});setHistoricalRuns(previous=>{const next={...previous};delete next[selected];return next;});setSelected('');setWorkspaceMode('home');setChecked(prev=>prev.filter(id=>id!==selected));setDrafts(prev=>{const next={...prev};delete next[selected];return next;});await refresh();})}>删除项目</Button></div></ProjectDialog>}
 {claimOpen&&<ProjectDialog error={error?`${error.category} · ${error.message}`:undefined} onDismiss={()=>{setClaimOpen(false);setError(undefined);}}><h2>认领旧工作区</h2><p>旧历史归入当前账号，原活动任务标记中断；不建立连接。</p>{adapter.kind==='web'&&<Label>原部署共享密码<Input type="password" value={former} onChange={e=>setFormer(e.target.value)}/></Label>}<div className="project-toolbar"><Button onPress={()=>{setClaimOpen(false);setError(undefined);}}>取消</Button><Button className="primary" isDisabled={busy} onPress={()=>void perform(async()=>{const receipt=await adapter.call('legacyClaim',adapter.kind==='web'?{formerPassword:former}:{});setFormer('');setClaimOpen(false);setClaimNeeded(false);setPreview(receipt);await refresh();})}>认领到当前账号</Button></div></ProjectDialog>}
 </div></ViewStateProvider>;
}
function ProjectCodec({adapter,project,runId,onError,...props}:{adapter:ProjectAdapter;project:ProjectSummary;runId?:string;onError:(e:unknown)=>void;capabilities?:Capabilities;perform:(work:()=>Promise<unknown>,message?:string)=>Promise<void>;busy:boolean;initialDraft?:CodecDraft;onDraftChange:(draft:CodecDraft)=>void}){
 const task=useProjectTask(adapter,project,runId,onError);
 const codecAdapter=useMemo(()=>projectCodecAdapter(adapter,project.id,runId),[adapter,project.id,runId]);
 return <CodecWorkspace {...props} adapter={codecAdapter} task={task}/>;
}
const ProjectEditor=memo(function ProjectEditor({adapter,draft,update,active,onSelect,groupIndex,onSelectGroup,onManageScenarios,onLibrary,onError}:{adapter:ProjectAdapter;onLibrary:(resourceId?:string,kind?:SharedResourceKind)=>void;onError:(error:unknown)=>void;draft:ProjectDraft;onManageScenarios:(reference?:string)=>void;update:(draft:ProjectDraft)=>void;active:ConfigTool;onSelect:(tool:ConfigTool)=>void;groupIndex:number|null;onSelectGroup:(index:number|null)=>void}){
 const config=draft.config;const profile=config.profile;
 const changeProfile=(patch:Partial<Profile>)=>update({...draft,config:{...config,profile:{...profile,...patch}}});
 const changeExecution=(patch:Partial<ProjectConfig['execution']>)=>update({...draft,config:{...config,execution:{...config.execution,...patch}}});
 const onConfig=(config:ProjectConfig)=>update({...draft,config});
 const jsonField=(key:string,value:unknown,apply:(value:Json)=>ProjectConfig)=>{
  const edit=(text:string)=>{const errors={...draft.editorErrors};let next=config;try{next=apply(JSON.parse(text));delete errors[key];}catch{errors[key]='JSON 尚未完整，未写入配置。';}update({...draft,editorText:{...draft.editorText,[key]:text},editorErrors:errors,config:next});};
  return <ObjectEditor label={key} value={draft.editorText?.[key]??JSON.stringify(value,null,2)} change={edit} error={draft.editorErrors?.[key]}/>;
 };

 return <div className="project-editor"><ProjectToolTabs label="终端配置工具" tabs={configTools} active={active} onSelect={onSelect} invalid={Object.keys(draft.editorErrors??{}).flatMap(key=>key==='项目参考设置 JSON'?['reference' as const]:['advanced' as const])}>
 {active==='terminals'&&<><p className="hint">项目默认配置供分组继承；点击下方分组行，设置协议、号段及独立目标。</p>
 <ProjectConnectionSettings {...{adapter,config,onLibrary,onError,onManageScenarios}} onConfigChange={onConfig}/>

 <ProjectTerminalGroups {...{adapter,config,onLibrary,onError}} onConfigChange={onConfig} resources={config.resources} onManageScenarios={onManageScenarios} profile={profile} selectedIndex={groupIndex} onSelect={onSelectGroup} onChange={groups=>onConfig(remapGroupBindings(config,groups))}/>
 </>}
 {active==='execution'&&<><div className="project-form-heading"><h3>运行与恢复</h3><span>持续运行不重跑已结束的一次性步骤；周期活动由场景声明。</span></div><div className="project-form-grid"><Label>渐进接入<Input aria-label="渐进接入" value={profile.rampUp??'0s'} onChange={e=>changeProfile({rampUp:e.target.value})}/></Label><Label>运行方式<Select aria-label="运行期限" value={config.execution.duration.mode} onValueChange={value=>changeExecution({duration:value==='continuous'?{mode:'continuous'}:{mode:'finite',duration:profile.duration??'60s'}})}><SelectOption value="finite">有限时长</SelectOption><SelectOption value="continuous">持续运行</SelectOption></Select></Label>{config.execution.duration.mode==='finite'&&<Label>时长<Input aria-label="有限时长" value={config.execution.duration.duration} onChange={e=>changeExecution({duration:{mode:'finite',duration:e.target.value}})}/></Label>}<Label>重连策略<Select aria-label="重连策略" value={config.execution.reconnect.mode} onValueChange={value=>changeExecution({reconnect:value==='continuous'?{mode:'continuous'}:{mode:'finite',attempts:3}})}><SelectOption value="finite">有限次数</SelectOption><SelectOption value="continuous">持续尝试</SelectOption></Select></Label>{config.execution.reconnect.mode==='finite'&&<Label>重连次数<Input type="number" min={0} value={config.execution.reconnect.attempts} onChange={e=>changeExecution({reconnect:{mode:'finite',attempts:Number(e.target.value)}})}/></Label>}<Label>局部失败<Select aria-label="局部失败" value={config.execution.failure} onValueChange={value=>changeExecution({failure:value as 'continue'|'stopProject'})}><SelectOption value="continue">其他终端继续</SelectOption><SelectOption value="stopProject">停止当前项目</SelectOption></Select></Label><Label>安全恢复入口<Select aria-label="安全恢复入口" value={config.execution.recovery.source} onValueChange={value=>changeExecution({recovery:value==='scenario'?{source:'scenario',reference:''}:value==='builtin'?{source:'builtin'}:{source:'disabled'}})}><SelectOption value="disabled">禁用恢复</SelectOption><SelectOption value="builtin">内置场景安全入口</SelectOption><SelectOption value="scenario">显式恢复场景</SelectOption></Select></Label>{config.execution.recovery.source==='scenario'&&<Label>恢复场景引用<Input value={config.execution.recovery.reference} onChange={e=>changeExecution({recovery:{source:'scenario',reference:e.target.value}})}/></Label>}</div>
 </>}
 {active==='advanced'&&<><h3>连接限制、重连退避与随机生成设置</h3><p className="hint">沿用 profile v1；seed 使用字符串。未知字段及非法设置由保存预检拒绝。</p>{jsonField('连接限制 JSON',profile.limits??{},value=>({...config,profile:{...profile,limits:value as Profile['limits']}}))}{jsonField('随机生成 JSON',profile.generation??{},value=>({...config,profile:{...profile,generation:value as Profile['generation']}}))}</>}
 {active==='retention'&&<><h3>观测保留与预算</h3><p className="hint">控制近期报文、异常上下文、指标和运行历史的保留范围与存储预算。</p><div className="project-form-grid">{Object.entries(config.retention).map(([key,value])=><Label key={key}>{({recentSeconds:'近期报文秒数',recentBytes:'近期字节预算',anomalyBeforeSeconds:'异常前文秒数',anomalyAfterSeconds:'异常后文秒数',anomalyBytes:'异常字节预算',metricBucketSeconds:'指标桶秒数',metricRetentionSeconds:'指标保留秒数',historyRuns:'保留运行条数'} as Record<string,string>)[key]}<Input type="number" min={0} value={value} onChange={e=>update({...draft,config:{...config,retention:{...config.retention,[key]:Number(e.target.value)}}})}/></Label>)}</div></>}
 {active==='reference'&&<><h3>项目参考对象 · 可选 xtream-codec</h3><p className="hint">仅此项目使用；需要宿主编译 xtream 功能。配置进入下一修订，不改变活动运行。</p>{jsonField('项目参考设置 JSON',config.reference,value=>({...config,reference:value}))}</>}
 </ProjectToolTabs></div>;
});
function ObjectEditor({label,value,change,error}:{label:string;value:string;change:(value:string)=>void;error?:string}){return <div><JsonEditor label={label} value={value} onChange={change} rows={7}/>{error&&<p className="warning">{error}</p>}</div>;}
function ProjectResources({adapter,draft,update,perform,state,setState,onLibrary,onError}:{onLibrary:(resourceId?:string,kind?:SharedResourceKind)=>void;onError:(error:unknown)=>void;adapter:ProjectAdapter;draft:ProjectDraft;update:(d:ProjectDraft)=>void;perform:(work:()=>Promise<unknown>,message?:string)=>Promise<void>;state:ProjectPageState;setState:(patch:Partial<ProjectPageState>)=>void}){
 const first=Object.keys(draft.config.resources)[0]??'scenarios/main.json';
 const {name,content}=state.resourceEditor??draft.resourceDraft??{name:first,content:draft.config.resources[first]??'{"formatVersion":1,"name":"自定义场景","steps":[]}'};
 const active=state.resourceTool??'editor';
 const edit=(name:string,content:string)=>setState({resourceEditor:{name,content}});
 const select=(name:string)=>setState({resourceTool:'editor',resourceCreation:undefined,resourceEditor:{name,content:draft.config.resources[name]??''}});
 const sceneBinding=bindingFor(draft.config,{type:'scenario',path:name});
 const apply=(name:string,content:string)=>{if(bindingFor(draft.config,{type:'scenario',path:name})){onError(new Error('此场景引用公共资源，请先解除引用再编辑。'));return;}edit(name,content);update({...draft,resourceDraft:{name,content},config:{...draft.config,resources:{...draft.config.resources,[name]:content}}});};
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
 const availableScenarios=useMemo(()=>scenarioChoices(draft.config.resources),[draft.config.resources]);
 const references=[{name:'公共场景',reference:draft.config.profile.scenario??'',inherited:false},...draft.config.profile.groups.map((group,index)=>({name:`分组 ${index+1} · ${group.name??group.version}`,reference:group.scenario??draft.config.profile.scenario??'',inherited:!group.scenario})),...(draft.config.execution.recovery.source==='scenario'?[{name:'安全恢复入口',reference:draft.config.execution.recovery.reference,inherited:false}]:[])];
 return <section className="project-resources"><ProjectToolTabs label="场景资源工具" tabs={resourceTools} active={active} onSelect={resourceTool=>setState({resourceTool})}>
 {active==='editor'&&<>{state.resourceCreation?<ScenarioTemplateForm value={state.resourceCreation} onChange={resourceCreation=>setState({resourceCreation})} resources={draft.config.resources} versions={commonScenarioVersions(draft.config.profile.groups)} onCreate={createResource} onCancel={()=>setState({resourceCreation:undefined})} onGuide={guide}/>:<><div className="project-section-toolbar"><span className="hint">直接用可视化表单编排步骤，也可从模板开始或编辑 JSON。</span><Button className="primary" isDisabled={state.resourcePending} onPress={create}><FilePlus2 size={14}/>新建场景</Button><Button isDisabled={state.resourcePending} onPress={beginTemplate}>从模板开始</Button><Button isDisabled={Boolean(sceneBinding)} onPress={()=>void perform(async()=>{const file=await adapter.openFile();if(file)apply(name,file.content);})}>导入到当前资源名</Button><Button onPress={()=>void perform(()=>adapter.saveFile(name.split('/').pop()??'scenario.json',content))}>导出原文</Button></div>{Object.keys(draft.config.resources).length===0&&<div className="scenario-resource-intro"><p className="hint">还没有自定义场景。点“新建场景”直接进入可视化编排，或选择“从模板开始”生成常用交互。</p><Button variant="ghost" onPress={guide}>查看格式与步骤指南</Button></div>}<div className="resource-name-toolbar"><Select aria-label="选择项目场景资源" value={name} onValueChange={value=>select(value)}><SelectOption value={name}>{name}</SelectOption>{Object.keys(draft.config.resources).filter(n=>n!==name).map(n=><SelectOption key={n}>{n}</SelectOption>)}</Select><Input aria-label="场景资源路径" value={name} onChange={e=>edit(e.target.value,content)} placeholder="scenarios/main.json"/><Button isDisabled={Boolean(sceneBinding)} onPress={()=>apply(name,content)}>添加 / 更新资源草稿</Button><Button variant="ghost" tone="danger" isDisabled={Boolean(sceneBinding)||!(name in draft.config.resources)} onPress={()=>{const resources={...draft.config.resources};delete resources[name];const next=Object.keys(resources)[0]??'scenarios/main.json';const resourceEditor={name:next,content:resources[next]??''};setState({resourceEditor});update({...draft,resourceDraft:resourceEditor,config:{...draft.config,resources}});}}>移除资源</Button></div><SharedResourcePicker {...{adapter,onLibrary,onError}} config={draft.config} kind="scenario" target={{type:'scenario',path:name}} onChange={(config,target)=>{const path=target?.type==='scenario'?target.path:name;setState({resourceEditor:{name:path,content:config.resources[path]??''}});update({...draft,config});}}/><ScenarioEditor key={name} label="场景资源原文" readOnly={Boolean(sceneBinding)} filename={name} value={content} onChange={text=>apply(name,text)} onPendingChange={resourcePending=>setState({resourcePending})}/><ScenarioTextDiagnostics content={content} onGuide={guide}/><p className="hint">资源加入草稿后可在公共场景或分组场景中选择；保存项目修订后再预检、启动。可视化和 JSON 编辑共用同一份原文，未编辑的精确数字保持不变。</p></>}</>}
 {active==='guide'&&<ScenarioAuthoringGuide onCreate={beginTemplate}/>}
 {active==='references'&&<><p className="hint">查看草稿中公共场景、分组覆盖和安全恢复入口的引用。点击项目资源可返回原文编辑。</p><div className="table-scroll"><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label="场景引用"><Table.Header><Table.Column id="column-0" isRowHeader>使用位置</Table.Column><Table.Column id="column-1">场景引用</Table.Column><Table.Column id="column-2">来源 / 状态</Table.Column></Table.Header><Table.Body>{references.map(row=><Table.Row key={row.name}><Table.Cell>{row.name}</Table.Cell><Table.Cell>{row.reference in draft.config.resources?<Button className="mono" onPress={()=>select(row.reference)}>{row.reference}</Button>:<code>{row.reference||'未设置'}</code>}</Table.Cell><Table.Cell className={resolveScenario(row.reference,availableScenarios).issue?'warning':''}>{resolveScenario(row.reference,availableScenarios).issue?'场景不可用':resolveScenario(row.reference,availableScenarios).source==='builtin'?'内置场景':'项目资源'}{row.inherited?' · 继承公共场景':''}</Table.Cell></Table.Row>)}</Table.Body></Table.Content></Table.ScrollContainer></Table></div></>}
 {active==='rules'&&<div className="project-tool-help"><h3>内置场景与引用规则</h3><p className="hint">公共场景与分组场景均可直接选择以下内置场景；批量和盲区补报不支持 2011。</p><BuiltinScenarioGuide/><dl className="project-facts"><dt>项目资源</dt><dd>在“资源编辑”中从模板创建、导入或编写场景 JSON，再到公共场景或分组场景的下拉列表中选择。资源路径如 <code>scenarios/main.json</code>。字段和步骤示例见“编写指南”。</dd><dt>恢复场景</dt><dd>自定义恢复入口必须显式声明；宿主不会重放旧 pending 请求或任意一次性前置操作。恢复场景需自行初始化所需变量及请求。</dd><dt>保存与生效</dt><dd>资源和引用随项目修订一起保存。当前活动运行继续使用接受启动时的冻结配置。</dd></dl></div>}
 </ProjectToolTabs></section>;
}

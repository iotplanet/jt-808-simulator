import {useWorkbenchTranslation} from './localization-react';
import {formatNumber,translate as t} from './localization.ts';
import {InlineAlert} from './inline-alert';
import {useEffect,useRef,useState} from 'react';
import type {CSSProperties,KeyboardEvent,PointerEvent,ReactNode} from 'react';
import {FlaskConical,Activity,Bell,BookOpen,FolderOpen,Info,Library,LayoutDashboard,PanelLeftClose,PanelRightClose,PanelBottomClose} from 'lucide-react';
import {Button} from './ui';
import {Chip} from '@heroui/react/chip';
import {Details} from './ui';
import {CodeEditor} from './code-editor';
import type {WorkbenchNotification} from './workbench-notifications';
import {formatDateTime} from './display-time';
import {runHealthLabel} from './project-health';
import type {ProjectSummary} from './contracts';
import type {ProjectDraft} from './project-state';
import {defaultWorkbenchLayout,dockSizes,readWorkbenchLayout,toggleTool,writeWorkbenchLayout,type WorkbenchLayout} from './workbench-layout';
import './workbench-docks.css';

const runStates={get accepted(){return t('shell:accepted');},get running(){return t('shell:states.running');},get stopping(){return t('shell:states.stopping');},get finished(){return t('shell:states.finished');}};
export function useWorkbenchLayout(scope:string){
 const [layout,setLayout]=useState(()=>readWorkbenchLayout(scope));
 useEffect(()=>writeWorkbenchLayout(scope,layout),[scope,layout]);
 return {layout,setLayout};
}
function RailButton({label,active=false,controls,onPress,children,count,shortcut}:{label:string;shortcut?:string;active?:boolean;controls?:string;onPress:()=>void;children:ReactNode;count?:number}){
 useWorkbenchTranslation();
 return <Button variant={active?'secondary':'ghost'} isIconOnly size="sm" aria-label={label} aria-pressed={active} aria-expanded={controls?active:undefined} aria-controls={controls} title={shortcut?`${label}（${shortcut}）`:label} onPress={onPress} className="dock-rail-button">{children}{Boolean(count)&&<span className="dock-unread" aria-label={t('shell:newNotifications',{count})}/>}</Button>;
}
export function WorkbenchDocks({layout,setLayout,projects,lab,children,right,bottom,onHome,onLibrary,home,library,unread}:{layout:WorkbenchLayout;setLayout:(value:WorkbenchLayout|((previous:WorkbenchLayout)=>WorkbenchLayout))=>void;projects:ReactNode;lab?:ReactNode;children:ReactNode;right:ReactNode;bottom:ReactNode;onHome:()=>void;onLibrary:()=>void;home:boolean;library:boolean;unread:number}){
 useWorkbenchTranslation();
 const root=useRef<HTMLDivElement>(null),[bounds,setBounds]=useState({width:1280,height:800});
 useEffect(()=>{const element=root.current;if(!element)return;const update=()=>{const rect=element.getBoundingClientRect();if(rect.width&&rect.height)setBounds({width:rect.width,height:rect.height});};update();const observer=new ResizeObserver(update);observer.observe(element);return()=>observer.disconnect();},[]);
 const sizes=dockSizes(layout,bounds.width,bounds.height);
 const showProjects=layout.projects&&(!sizes.compact||!layout.right);
 const focusRail=(id:string)=>root.current?.querySelector<HTMLButtonElement>(`nav button[aria-controls="${id}"][aria-pressed="true"]`)?.focus({preventScroll:true});
 const isLab=layout.leftTool==='lab';
 const toggleLeft=(leftTool?:'lab')=>{
  const close=showProjects&&layout.leftTool===leftTool;
  if(close)focusRail('dock-projects');
  setLayout(value=>({...value,leftTool,projects:!close,...(sizes.compact?{right:null}:{})}));
 };
 const toggleRight=(tool:'inspector'|'help')=>setLayout(value=>({...value,right:toggleTool(value.right,tool),...(sizes.compact?{projects:false}:{})}));
 useEffect(()=>{const key=(event:globalThis.KeyboardEvent)=>{
  if(event.repeat||document.querySelector('[role=dialog],[role=listbox],[role=menu]'))return;
  if((event.metaKey||event.ctrlKey)&&!event.altKey&&event.key==='\\'){event.preventDefault();toggleLeft();}
  if(event.key==='Escape'&&!event.defaultPrevented&&event.target instanceof HTMLElement&&!event.target.closest('input,textarea,[contenteditable=true],[role=combobox]')){
   const tool=event.target.closest('[data-dock-tool]')?.getAttribute('data-dock-tool');
   if(tool){event.preventDefault();focusRail(tool==='projects'?'dock-projects':tool==='right'?'dock-right':'dock-bottom');setLayout(value=>({...value,...(tool==='projects'?{projects:false}:tool==='right'?{right:null}:{bottom:null})}));}
  }
 };window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[setLayout,sizes.compact,showProjects,isLab]);
 const style={'--dock-left':`${sizes.left}px`,'--dock-right':`${sizes.right}px`,'--dock-bottom':`${sizes.bottom}px`} as CSSProperties;
 return <div ref={root} className={`ide-dock-layout ${showProjects?'has-projects':''} ${layout.right?'has-right':''} ${sizes.compact?'dock-compact':''}`} style={style}>
  <nav className="dock-rail dock-left-rail" aria-label={t('shell:leftTools')}><RailButton label={t('shell:projectWindow')} shortcut={t('shell:shortcutTree')} active={showProjects&&!isLab} controls="dock-projects" onPress={()=>toggleLeft()}><FolderOpen size={18}/></RailButton>{lab&&<RailButton label={t('lab:title')} active={showProjects&&isLab} controls="dock-projects" onPress={()=>toggleLeft('lab')}><FlaskConical size={18}/></RailButton>}<RailButton label={t('shell:home')} active={home} onPress={onHome}><LayoutDashboard size={18}/></RailButton><RailButton label={t('shell:library')} active={library} onPress={onLibrary}><Library size={18}/></RailButton><div className="dock-rail-spacer"/><RailButton label={t('shell:runWindow')} active={layout.bottom==='runs'} controls="dock-bottom" onPress={()=>setLayout(value=>({...value,bottom:toggleTool(value.bottom,'runs')}))}><Activity size={18}/></RailButton></nav>
  {showProjects&&<><div id="dock-projects" className="dock-projects" data-dock-tool="projects">{isLab?lab:projects}<Button className="dock-panel-hide" variant="ghost" isIconOnly aria-label={t(isLab?'lab:hide':'shell:hideProjects')} title={t(isLab?'lab:hide':'shell:hideProjects')} onPress={()=>toggleLeft(layout.leftTool)}><PanelLeftClose size={14}/></Button></div><DockResize axis="left" layout={layout} setLayout={setLayout} actual={sizes.left} max={Math.min(480,bounds.width-76-360-sizes.right)}/></>}
  <div className="dock-center">{children}{layout.bottom&&<><DockResize axis="bottom" layout={layout} setLayout={setLayout} actual={sizes.bottom} max={Math.min(600,bounds.height-180)}/><section id="dock-bottom" data-dock-tool="bottom" className="dock-bottom" aria-label={layout.bottom==='runs'?t('shell:runWindow'):t('shell:notificationWindow')}><header className="dock-tool-heading"><div className="dock-tool-switch"><Button variant={layout.bottom==='runs'?'secondary':'ghost'} onPress={()=>setLayout(value=>({...value,bottom:'runs'}))}><Activity size={14}/>{t('shell:runs')}</Button><Button variant={layout.bottom==='notifications'?'secondary':'ghost'} onPress={()=>setLayout(value=>({...value,bottom:'notifications'}))}><Bell size={14}/>{t('shell:notifications')}</Button></div><Button variant="ghost" isIconOnly aria-label={t('shell:hideBottom')} onPress={()=>{focusRail('dock-bottom');setLayout(value=>({...value,bottom:null}));}}><PanelBottomClose size={14}/></Button></header><div className="dock-tool-content">{bottom}</div></section></>}</div>
  {layout.right&&<><DockResize axis="right" layout={layout} setLayout={setLayout} actual={sizes.right} max={Math.min(480,bounds.width-76-360-sizes.left)}/><aside id="dock-right" data-dock-tool="right" className="dock-right" aria-label={layout.right==='inspector'?t('shell:inspector'):t('shell:guide')}><header className="dock-tool-heading"><strong>{layout.right==='inspector'?<><Info size={14}/>{t('shell:inspector')}</>:<><BookOpen size={14}/>{t('shell:guide')}</>}</strong><Button variant="ghost" isIconOnly aria-label={t('shell:hideRight')} onPress={()=>{focusRail('dock-right');setLayout(value=>({...value,right:null}));}}><PanelRightClose size={14}/></Button></header><div className="dock-tool-content">{right}</div></aside></>}
  <nav className="dock-rail dock-right-rail" aria-label={t('shell:rightTools')}><RailButton label={t('shell:inspector')} active={layout.right==='inspector'} controls="dock-right" onPress={()=>toggleRight('inspector')}><Info size={18}/></RailButton><RailButton label={t('shell:guide')} active={layout.right==='help'} controls="dock-right" onPress={()=>toggleRight('help')}><BookOpen size={18}/></RailButton><div className="dock-rail-spacer"/><RailButton label={t('shell:notificationWindow')} active={layout.bottom==='notifications'} controls="dock-bottom" count={unread} onPress={()=>setLayout(value=>({...value,bottom:toggleTool(value.bottom,'notifications')}))}><Bell size={18}/></RailButton></nav>
 </div>;
}
function DockResize({axis,layout,setLayout,actual,max}:{axis:'left'|'right'|'bottom';layout:WorkbenchLayout;setLayout:(value:WorkbenchLayout|((previous:WorkbenchLayout)=>WorkbenchLayout))=>void;actual:number;max:number}){
 useWorkbenchTranslation();
 const cleanup=useRef<(()=>void)|undefined>(undefined);
 useEffect(()=>()=>cleanup.current?.(),[]);
 const property=axis==='bottom'?'bottomHeight':axis==='left'?'leftWidth':'rightWidth',min=axis==='bottom'?120:axis==='left'?200:240;
 const apply=(size:number)=>setLayout(previous=>({...previous,[property]:Math.round(Math.min(Math.max(min,max),Math.max(min,size)))}));
 const start=(event:PointerEvent<HTMLDivElement>)=>{if(event.button!==0)return;event.preventDefault();cleanup.current?.();const initial=axis==='bottom'?event.clientY:event.clientX;const pointer=event.pointerId;
  const move=(e:globalThis.PointerEvent)=>{if(e.pointerId!==pointer)return;apply(actual+((axis==='bottom'?e.clientY:e.clientX)-initial)*(axis==='left'?1:-1));};
  const stop=()=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',end);document.removeEventListener('pointercancel',end);window.removeEventListener('blur',stop);document.documentElement.classList.remove('dock-resizing','dock-resizing-horizontal');cleanup.current=undefined;};
  const end=(e:globalThis.PointerEvent)=>{if(e.pointerId===pointer)stop();};
  document.addEventListener('pointermove',move);document.addEventListener('pointerup',end);document.addEventListener('pointercancel',end);window.addEventListener('blur',stop);document.documentElement.classList.add('dock-resizing');if(axis==='bottom')document.documentElement.classList.add('dock-resizing-horizontal');cleanup.current=stop;
 };
 const key=(event:KeyboardEvent)=>{let next:number|undefined;if(event.key==='Home')next=min;else if(event.key==='End')next=max;else if((axis==='bottom'?['ArrowUp','ArrowDown']:['ArrowLeft','ArrowRight']).includes(event.key)){const positive=axis==='left'?event.key==='ArrowRight':axis==='right'?event.key==='ArrowLeft':event.key==='ArrowUp';next=actual+(positive?1:-1)*(event.shiftKey?40:10);}if(next!==undefined){event.preventDefault();apply(next);}};
 return <div className={`dock-resize dock-resize-${axis}`} role="separator" tabIndex={0} aria-label={`${axis==='left'?t(layout.leftTool?'lab:width':'shell:projectWidth'):axis==='right'?t('shell:rightWidth'):t('shell:bottomHeight')}`} aria-orientation={axis==='bottom'?'horizontal':'vertical'} aria-valuemin={Math.min(min,actual)} aria-valuemax={Math.max(max,actual,min)} aria-valuenow={actual} onPointerDown={start} onKeyDown={key} onDoubleClick={()=>setLayout({...layout,[property]:defaultWorkbenchLayout[property]})} title={t('shell:resizeHint')}/>;
}
export function ProjectInspector({project,draft,onOpen}:{project?:ProjectSummary;draft?:ProjectDraft;onOpen:(view:'overview'|'config'|'monitor')=>void}){
 useWorkbenchTranslation();
 if(!project)return <div className="dock-empty"><Info size={24}/><strong>{t('shell:chooseProject')}</strong><p>{t('shell:inspectorHelp')}</p></div>;
 const profile=draft?.config.profile;const serverDefaults=draft?.config.serverDefaults;
 return <div className="dock-inspector"><h3>{draft?.name??project.name}</h3><p>{(draft?.description??project.description)||t('shell:noDescription')}</p><dl><dt>{t('shell:savedRevision')}</dt><dd>r{project.revision}</dd><dt>{t('shell:currentDraft')}</dt><dd>{draft?.dirty?t('shell:unsaved'):t('shell:synced')}{draft&&` · ${t('shell:basedOn',{revision:draft.baseRevision})}`}</dd><dt>{t('shell:runState')}</dt><dd>{project.activeRun?`${runStates[project.activeRun.lifecycle]} · ${runHealthLabel(project.activeRun.health)}`:t('shell:states.stopped')}</dd>{project.activeRun&&<><dt>{t('shell:activeRevision')}</dt><dd>r{project.activeRun.revision}</dd></>}{profile&&<><dt>{t('shell:defaultServer')}</dt><dd><code>{serverDefaults?`${serverDefaults.host} · TCP ${serverDefaults.tcpPort??t('shell:notConfigured')} / UDP ${serverDefaults.udpPort??t('shell:notConfigured')}`:`${profile.server.host}:${profile.server.port}`}</code></dd><dt>{t('shell:terminalGroups')}</dt><dd>{t('shell:groupCount',{count:profile.groups.length})}</dd><dt>{t('shell:scenario')}</dt><dd><code>{profile.scenario??t('shell:notSet')}</code></dd></>}</dl><div className="dock-inspector-actions"><Button onPress={()=>onOpen('overview')}>{t('shell:overview')}</Button><Button onPress={()=>onOpen('config')}>{t('shell:configuration')}</Button><Button onPress={()=>onOpen('monitor')}>{t('shell:monitor')}</Button></div>{project.activeRun&&project.activeRun.revision!==project.revision&&<InlineAlert status="accent" title={t('shell:frozenRevision')}>{t('shell:frozenHelp')}</InlineAlert>}</div>;
}
export function WorkspaceHelp({library}:{library:boolean}){
 useWorkbenchTranslation();
 return <div className="dock-help"><h3>{library?t('shell:libraryWorkspace'):t('shell:workspaceActions')}</h3><p>{library?t('shell:libraryHelp'):t('shell:workspaceHelp')}</p><h4>{t('shell:actions')}</h4><p>{t('shell:actionsHelp')}</p><h4>{t('shell:toolWindows')}</h4><p>{t('shell:toolsHelp')}</p><h4>{t('shell:keyboard')}</h4><dl><dt>{t('shell:shortcutTree')}</dt><dd>{t('shell:toggleTree')}</dd><dt>⌘ / Ctrl + S</dt><dd>{t('shell:saveCurrent')}</dd><dt>Alt + 1…6</dt><dd>{t('shell:switchView')}</dd><dt>Esc</dt><dd>{t('shell:escapeTool')}</dd></dl><p>{t('shell:layoutHelp')}</p></div>;
}
export function RunsTool({projects,total,onOpen}:{projects:ProjectSummary[];total:number;onOpen:(project:ProjectSummary)=>void}){
 useWorkbenchTranslation();
 const runs=projects.filter(project=>project.activeRun);
 return <div className="dock-runs">{runs.length?<><div className="dock-run-columns"><span>{t('shell:projects')}</span><span>{t('shell:runState')}</span><span>{t('shell:revision')}</span><span>{t('shell:startedAt')}</span></div>{runs.map(project=><Button key={project.id} variant="ghost" className="dock-run-row" onPress={()=>onOpen(project)} aria-label={t('shell:monitorProject',{name:project.name})}><span><Activity size={13}/>{project.name}</span><span>{runStates[project.activeRun!.lifecycle]} · {runHealthLabel(project.activeRun!.health)}</span><span>r{project.activeRun!.revision}</span><time>{formatDateTime(project.activeRun!.createdAt)}</time></Button>)}</>:<div className="dock-empty"><Activity size={24}/><p>{t('shell:noActiveRuns')}</p></div>}{total>projects.length&&<p className="hint">{t('shell:snapshotProjects',{shown:formatNumber(projects.length),total:formatNumber(total)})}</p>}</div>;
}
export function NotificationsTool({items,onClear}:{items:WorkbenchNotification[];onClear:()=>void}){
 useWorkbenchTranslation();
 return <div className="dock-notifications">{items.length?<><div className="dock-notification-toolbar"><span>{t('shell:recentNotifications',{count:items.length})}</span><Button variant="ghost" tone="warning" size="sm" onPress={onClear}>{t('shell:clearNotifications')}</Button></div>{[...items].reverse().map(item=><div key={item.id} className={`dock-notification ${item.kind}`}><time>{formatDateTime(item.at)}</time><div className="dock-notification-message"><Chip size="sm" variant="soft" color={{success:'success',error:'danger',warning:'warning',info:'accent'}[item.kind] as 'success'|'danger'|'warning'|'accent'}>{{success:t('shell:success'),error:t('shell:error'),warning:t('shell:warning'),info:t('shell:info')}[item.kind]}</Chip><span>{item.message}</span>{item.detail&&<Details stateId={`notification:${item.id}:details`} summary={t('shell:rawError')}><CodeEditor stateId={`notification:${item.id}:raw`} label={t('shell:rawNotification',{id:item.id})} value={item.detail} language="text" readOnly rows={3}/></Details>}</div></div>)}</>:<div className="dock-empty"><Bell size={24}/><p>{t('shell:noNotifications')}</p></div>}</div>;
}

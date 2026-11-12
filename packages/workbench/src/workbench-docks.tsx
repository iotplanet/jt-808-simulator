import {InlineAlert} from './inline-alert';
import {useEffect,useRef,useState} from 'react';
import type {CSSProperties,KeyboardEvent,PointerEvent,ReactNode} from 'react';
import {Activity,Bell,BookOpen,FolderOpen,Info,Library,LayoutDashboard,PanelLeftClose,PanelRightClose,PanelBottomClose} from 'lucide-react';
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

const runStates={accepted:'已接受',running:'运行中',stopping:'停止中',finished:'已结束'};
export function useWorkbenchLayout(scope:string){
 const [layout,setLayout]=useState(()=>readWorkbenchLayout(scope));
 useEffect(()=>writeWorkbenchLayout(scope,layout),[scope,layout]);
 return {layout,setLayout};
}
function RailButton({label,active=false,controls,onPress,children,count,shortcut}:{label:string;shortcut?:string;active?:boolean;controls?:string;onPress:()=>void;children:ReactNode;count?:number}){
 return <Button variant={active?'secondary':'ghost'} isIconOnly size="sm" aria-label={label} aria-pressed={active} aria-expanded={controls?active:undefined} aria-controls={controls} title={shortcut?`${label}（${shortcut}）`:label} onPress={onPress} className="dock-rail-button">{children}{Boolean(count)&&<span className="dock-unread" aria-label={`${count} 条新通知`}/>}</Button>;
}
export function WorkbenchDocks({layout,setLayout,projects,children,right,bottom,onHome,onLibrary,home,library,unread}:{layout:WorkbenchLayout;setLayout:(value:WorkbenchLayout|((previous:WorkbenchLayout)=>WorkbenchLayout))=>void;projects:ReactNode;children:ReactNode;right:ReactNode;bottom:ReactNode;onHome:()=>void;onLibrary:()=>void;home:boolean;library:boolean;unread:number}){
 const root=useRef<HTMLDivElement>(null),[bounds,setBounds]=useState({width:1280,height:800});
 useEffect(()=>{const element=root.current;if(!element)return;const update=()=>{const rect=element.getBoundingClientRect();if(rect.width&&rect.height)setBounds({width:rect.width,height:rect.height});};update();const observer=new ResizeObserver(update);observer.observe(element);return()=>observer.disconnect();},[]);
 const sizes=dockSizes(layout,bounds.width,bounds.height);
 const showProjects=layout.projects&&(!sizes.compact||!layout.right);
 const focusRail=(id:string)=>root.current?.querySelector<HTMLButtonElement>(`nav button[aria-controls="${id}"][aria-pressed="true"]`)?.focus({preventScroll:true});
 const toggleProjects=()=>{if(showProjects)focusRail('dock-projects');setLayout(value=>({...value,projects:!showProjects,...(sizes.compact?{right:null}:{})}));};
 const toggleRight=(tool:'inspector'|'help')=>setLayout(value=>({...value,right:toggleTool(value.right,tool),...(sizes.compact?{projects:false}:{})}));
 useEffect(()=>{const key=(event:globalThis.KeyboardEvent)=>{
  if(event.repeat||document.querySelector('[role=dialog],[role=listbox],[role=menu]'))return;
  if((event.metaKey||event.ctrlKey)&&!event.altKey&&event.key==='\\'){event.preventDefault();setLayout(value=>({...value,projects:!showProjects,...(sizes.compact?{right:null}:{})}));}
  if(event.key==='Escape'&&!event.defaultPrevented&&event.target instanceof HTMLElement&&!event.target.closest('input,textarea,[contenteditable=true],[role=combobox]')){
   const tool=event.target.closest('[data-dock-tool]')?.getAttribute('data-dock-tool');
   if(tool){event.preventDefault();focusRail(tool==='projects'?'dock-projects':tool==='right'?'dock-right':'dock-bottom');setLayout(value=>({...value,...(tool==='projects'?{projects:false}:tool==='right'?{right:null}:{bottom:null})}));}
  }
 };window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key);},[setLayout,sizes.compact,showProjects]);
 const style={'--dock-left':`${sizes.left}px`,'--dock-right':`${sizes.right}px`,'--dock-bottom':`${sizes.bottom}px`} as CSSProperties;
 return <div ref={root} className={`ide-dock-layout ${showProjects?'has-projects':''} ${layout.right?'has-right':''} ${sizes.compact?'dock-compact':''}`} style={style}>
  <nav className="dock-rail dock-left-rail" aria-label="左侧工具窗口"><RailButton label="项目窗口" shortcut="⌘ / Ctrl + 反斜杠" active={showProjects} controls="dock-projects" onPress={toggleProjects}><FolderOpen size={18}/></RailButton><RailButton label="首页仪表盘" active={home} onPress={onHome}><LayoutDashboard size={18}/></RailButton><RailButton label="公共资源" active={library} onPress={onLibrary}><Library size={18}/></RailButton><div className="dock-rail-spacer"/><RailButton label="运行窗口" active={layout.bottom==='runs'} controls="dock-bottom" onPress={()=>setLayout(value=>({...value,bottom:toggleTool(value.bottom,'runs')}))}><Activity size={18}/></RailButton></nav>
  {showProjects&&<><div id="dock-projects" className="dock-projects" data-dock-tool="projects">{projects}<Button className="dock-panel-hide" variant="ghost" isIconOnly aria-label="隐藏项目窗口" title="隐藏项目窗口" onPress={toggleProjects}><PanelLeftClose size={14}/></Button></div><DockResize axis="left" layout={layout} setLayout={setLayout} actual={sizes.left} max={Math.min(480,bounds.width-76-360-sizes.right)}/></>}
  <div className="dock-center">{children}{layout.bottom&&<><DockResize axis="bottom" layout={layout} setLayout={setLayout} actual={sizes.bottom} max={Math.min(600,bounds.height-180)}/><section id="dock-bottom" data-dock-tool="bottom" className="dock-bottom" aria-label={layout.bottom==='runs'?'运行窗口':'通知窗口'}><header className="dock-tool-heading"><div className="dock-tool-switch"><Button variant={layout.bottom==='runs'?'secondary':'ghost'} onPress={()=>setLayout(value=>({...value,bottom:'runs'}))}><Activity size={14}/>运行</Button><Button variant={layout.bottom==='notifications'?'secondary':'ghost'} onPress={()=>setLayout(value=>({...value,bottom:'notifications'}))}><Bell size={14}/>通知</Button></div><Button variant="ghost" isIconOnly aria-label="隐藏底部窗口" onPress={()=>{focusRail('dock-bottom');setLayout(value=>({...value,bottom:null}));}}><PanelBottomClose size={14}/></Button></header><div className="dock-tool-content">{bottom}</div></section></>}</div>
  {layout.right&&<><DockResize axis="right" layout={layout} setLayout={setLayout} actual={sizes.right} max={Math.min(480,bounds.width-76-360-sizes.left)}/><aside id="dock-right" data-dock-tool="right" className="dock-right" aria-label={layout.right==='inspector'?'项目检查器':'使用指南'}><header className="dock-tool-heading"><strong>{layout.right==='inspector'?<><Info size={14}/>项目检查器</>:<><BookOpen size={14}/>使用指南</>}</strong><Button variant="ghost" isIconOnly aria-label="隐藏右侧窗口" onPress={()=>{focusRail('dock-right');setLayout(value=>({...value,right:null}));}}><PanelRightClose size={14}/></Button></header><div className="dock-tool-content">{right}</div></aside></>}
  <nav className="dock-rail dock-right-rail" aria-label="右侧工具窗口"><RailButton label="项目检查器" active={layout.right==='inspector'} controls="dock-right" onPress={()=>toggleRight('inspector')}><Info size={18}/></RailButton><RailButton label="使用指南" active={layout.right==='help'} controls="dock-right" onPress={()=>toggleRight('help')}><BookOpen size={18}/></RailButton><div className="dock-rail-spacer"/><RailButton label="通知窗口" active={layout.bottom==='notifications'} controls="dock-bottom" count={unread} onPress={()=>setLayout(value=>({...value,bottom:toggleTool(value.bottom,'notifications')}))}><Bell size={18}/></RailButton></nav>
 </div>;
}
function DockResize({axis,layout,setLayout,actual,max}:{axis:'left'|'right'|'bottom';layout:WorkbenchLayout;setLayout:(value:WorkbenchLayout|((previous:WorkbenchLayout)=>WorkbenchLayout))=>void;actual:number;max:number}){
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
 return <div className={`dock-resize dock-resize-${axis}`} role="separator" tabIndex={0} aria-label={`${axis==='left'?'项目窗口宽度':axis==='right'?'右侧窗口宽度':'底部窗口高度'}`} aria-orientation={axis==='bottom'?'horizontal':'vertical'} aria-valuemin={Math.min(min,actual)} aria-valuemax={Math.max(max,actual,min)} aria-valuenow={actual} onPointerDown={start} onKeyDown={key} onDoubleClick={()=>setLayout({...layout,[property]:defaultWorkbenchLayout[property]})} title="拖动调整大小；方向键微调；双击还原"/>;
}
export function ProjectInspector({project,draft,onOpen}:{project?:ProjectSummary;draft?:ProjectDraft;onOpen:(view:'overview'|'config'|'monitor')=>void}){
 if(!project)return <div className="dock-empty"><Info size={24}/><strong>选择一个项目</strong><p>打开项目页签后，在这里查看项目修订、连接与运行状态。</p></div>;
 const profile=draft?.config.profile;const serverDefaults=draft?.config.serverDefaults;
 return <div className="dock-inspector"><h3>{draft?.name??project.name}</h3><p>{(draft?.description??project.description)||'尚未填写项目说明'}</p><dl><dt>已保存修订</dt><dd>r{project.revision}</dd><dt>当前草稿</dt><dd>{draft?.dirty?'未保存':'已同步'}{draft&&` · 基于 r${draft.baseRevision}`}</dd><dt>运行状态</dt><dd>{project.activeRun?`${runStates[project.activeRun.lifecycle]} · ${runHealthLabel(project.activeRun.health)}`:'已停止'}</dd>{project.activeRun&&<><dt>活动修订</dt><dd>r{project.activeRun.revision}</dd></>}{profile&&<><dt>默认服务器</dt><dd><code>{serverDefaults?`${serverDefaults.host} · TCP ${serverDefaults.tcpPort??'未配置'} / UDP ${serverDefaults.udpPort??'未配置'}`:`${profile.server.host}:${profile.server.port}`}</code></dd><dt>终端分组</dt><dd>{profile.groups.length} 组</dd><dt>场景</dt><dd><code>{profile.scenario??'未设置'}</code></dd></>}</dl><div className="dock-inspector-actions"><Button onPress={()=>onOpen('overview')}>项目概览</Button><Button onPress={()=>onOpen('config')}>终端配置</Button><Button onPress={()=>onOpen('monitor')}>终端监控</Button></div>{project.activeRun&&project.activeRun.revision!==project.revision&&<InlineAlert status="accent" title="活动运行使用启动时的修订">后续保存不会切换正在运行的终端。</InlineAlert>}</div>;
}
export function WorkspaceHelp({library}:{library:boolean}){
 return <div className="dock-help"><h3>{library?'公共资源工作区':'工作区操作'}</h3><p>{library?'选择资源后在右侧编辑；场景步骤和参数独立滚动。已有项目固定引用保存时的版本。':'从项目树打开配置、场景和监控。每个项目独立运行，页签切换保留未保存的项目草稿。'}</p><h4>项目操作</h4><p>标题栏右侧提供保存和启动 / 停止，主题和账号入口位于其后。预检、导出、复制及删除在省略号菜单中；勾选多个项目时，运行按钮显示操作数量，文件和管理操作仍只作用于当前项目。</p><h4>工具窗口</h4><p>再次点击四周的同一图标可以收起窗口。拖动分隔线调整大小，双击还原；聚焦分隔线后也可用方向键调整。</p><h4>键盘操作</h4><dl><dt>⌘ / Ctrl + 反斜杠</dt><dd>展开 / 收起项目树</dd><dt>⌘ / Ctrl + S</dt><dd>保存当前项目</dd><dt>Alt + 1…6</dt><dd>切换当前项目视图</dd><dt>Esc</dt><dd>焦点位于工具窗口时收起（编辑输入除外）</dd></dl><p>窗口尺寸和展开状态按执行端、账号保存在当前设备。关闭窗口或离开页面后，宿主中已启动的项目继续运行。</p></div>;
}
export function RunsTool({projects,total,onOpen}:{projects:ProjectSummary[];total:number;onOpen:(project:ProjectSummary)=>void}){
 const runs=projects.filter(project=>project.activeRun);
 return <div className="dock-runs">{runs.length?<><div className="dock-run-columns"><span>项目</span><span>运行状态</span><span>修订</span><span>开始时间</span></div>{runs.map(project=><Button key={project.id} variant="ghost" className="dock-run-row" onPress={()=>onOpen(project)} aria-label={`监控运行项目 ${project.name}`}><span><Activity size={13}/>{project.name}</span><span>{runStates[project.activeRun!.lifecycle]} · {runHealthLabel(project.activeRun!.health)}</span><span>r{project.activeRun!.revision}</span><time>{formatDateTime(project.activeRun!.createdAt)}</time></Button>)}</>:<div className="dock-empty"><Activity size={24}/><p>当前工作区快照中没有活动运行。保存项目后，可从项目工具栏启动。</p></div>}{total>projects.length&&<p className="hint">显示工作区快照中的 {projects.length} 个项目（活动项目优先），账号共 {total} 个项目；完整统计见首页仪表盘。</p>}</div>;
}
export function NotificationsTool({items,onClear}:{items:WorkbenchNotification[];onClear:()=>void}){
 return <div className="dock-notifications">{items.length?<><div className="dock-notification-toolbar"><span>本次会话 · 最近 {items.length} 条</span><Button variant="ghost" tone="warning" size="sm" onPress={onClear}>清空通知</Button></div>{[...items].reverse().map(item=><div key={item.id} className={`dock-notification ${item.kind}`}><time>{formatDateTime(item.at)}</time><div className="dock-notification-message"><Chip size="sm" variant="soft" color={{success:'success',error:'danger',warning:'warning',info:'accent'}[item.kind] as 'success'|'danger'|'warning'|'accent'}>{{success:'成功',error:'错误',warning:'警告',info:'信息'}[item.kind]}</Chip><span>{item.message}</span>{item.detail&&<Details summary="原始错误详情"><CodeEditor label={`通知 ${item.id} 原始错误`} value={item.detail} language="text" readOnly rows={3}/></Details>}</div></div>)}</>:<div className="dock-empty"><Bell size={24}/><p>暂无通知。保存、导入和运行控制的结果会记录在这里。</p></div>}</div>;
}

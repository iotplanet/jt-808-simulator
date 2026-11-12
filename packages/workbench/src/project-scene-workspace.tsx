import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {CSSProperties} from 'react';
import {Alert} from '@heroui/react/alert';
import {Chip} from '@heroui/react/chip';
import {Drawer} from '@heroui/react/drawer';
import {Dropdown} from '@heroui/react/dropdown';
import {Modal} from '@heroui/react/modal';
import {Copy,FileInput,FileOutput,FileJson,Info,Link2,LockKeyhole,Maximize2,Minimize2,MoreHorizontal,PanelLeftClose,PanelLeftOpen,Save,Search,Trash2,Waypoints,X} from 'lucide-react';
import {Button,Input,Label} from './ui';
import {ScenarioEditor} from './scenario-editor';
import {ScenarioTextDiagnostics} from './scenario-authoring-ui';
import {projectScenarioChoices} from './scenario-catalog';
import {bindingFor} from './shared-resource-state';
import {SharedResourcePicker} from './shared-resource-picker';
import {EditorPaneResize} from './editor-pane-resize';
import {PageNavigation} from './page-navigation';
import {useViewState,ViewScrollBoundary} from './view-state';
import type {ProjectConfig,SharedResourceKind} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import type {SceneEditorPresentation} from './shared-scene-document';
import './project-scene-workspace.css';

interface Props {
 adapter:ProjectAdapter;config:ProjectConfig;name:string;content:string;pending:boolean;busy:boolean;dirty:boolean;uses:number;
 onSelect:(name:string)=>void;onChange:(text:string)=>void;onEditPath:(path:string)=>void;onApply:()=>void;
 onCopy:()=>void;onRemove:()=>void;onImport:()=>void;onExport:()=>void;onSave:()=>void;
 onPendingChange:(pending:boolean)=>void;onGuide:()=>void;onCreate:()=>void;
 onLibrary:(resourceId?:string,kind?:SharedResourceKind)=>void;onError:(error:unknown)=>void;
 onConfigChange:(config:ProjectConfig,path?:string)=>void;
}

/** Project scenes share the library's document layout, while saving stays project-scoped. */
export function ProjectSceneWorkspace(props:Props){
 const {adapter,config,name,content,pending,busy,dirty,uses,onSelect,onChange,onEditPath,onApply,onCopy,onRemove,onImport,onExport,onSave,onPendingChange,onGuide,onCreate,onLibrary,onError,onConfigChange}=props;
 const layout=useRef<HTMLDivElement>(null),documentRoot=useRef<HTMLElement>(null),restoreFocus=useRef(false);
 const [width,setWidth]=useState(0),[info,setInfo]=useState(false),[remove,setRemove]=useState(false),[listOpen,setListOpen]=useState(false);
 const [presentation,setPresentation]=useState<SceneEditorPresentation>('inline');
 const [hidden,setHidden]=useViewState('projectSceneListHidden',false),[listWidth,setListWidth]=useViewState('projectSceneListWidth',200);
 const [search,setSearch]=useViewState('projectSceneSearch',''),[page,setPage]=useViewState('projectScenePage',0);
 const binding=bindingFor(config,{type:'scenario',path:name});
 const scenes=useMemo(()=>projectScenarioChoices(config.resources),[config.resources]);
 const current=scenes.find(scene=>scene.reference===name),hasScene=Boolean(current||content),narrow=width>0&&width<980;
 const title=binding?.name??current?.title??(name.split('/').at(-1)||'未命名场景');
 const filtered=useMemo(()=>scenes.filter(scene=>`${scene.title} ${scene.reference}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())),[scenes,search]);
 const pages=Math.ceil(filtered.length/20),activePage=Math.min(page,Math.max(0,pages-1));
 const fullscreen=presentation==='fullscreen',transitioning=presentation==='opening'||presentation==='closing';
 useLayoutEffect(()=>{const element=layout.current;if(!element)return;setWidth(element.clientWidth);const observer=new ResizeObserver(entries=>setWidth(entries[0].contentRect.width));observer.observe(element);return()=>observer.disconnect();},[]);
 // Flush editor/CodeMirror view refs before moving the single editor into the modal.
 useLayoutEffect(()=>{if(presentation==='opening')setPresentation('fullscreen');else if(presentation==='closing'){restoreFocus.current=true;setPresentation('inline');}else if(presentation==='inline'&&restoreFocus.current){restoreFocus.current=false;documentRoot.current?.querySelector<HTMLButtonElement>('[aria-label="满屏编辑"]')?.focus({preventScroll:true});}},[presentation]);
 useEffect(()=>{if(!fullscreen)return;const key=(event:KeyboardEvent)=>{if(!(event.metaKey||event.ctrlKey)||event.key.toLowerCase()!=='s')return;event.preventDefault();if(event.repeat||document.querySelector('[role=menu],[role=listbox]')||event.target instanceof Element&&event.target.closest('[role=dialog]')?.getAttribute('data-project-scene-fullscreen')===null)return;if(dirty&&!busy&&!pending)onSave();};window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true);},[fullscreen,dirty,busy,pending,onSave]);
 const choose=(path:string)=>{if(pending||busy)return;onSelect(path);setListOpen(false);};
 const navigator=<aside className="project-scene-navigator" aria-label="项目场景列表">
  <div className="project-scene-list-heading"><strong><Waypoints size={14}/>项目场景</strong><Chip size="sm" variant="soft">{scenes.length}</Chip>{!narrow&&<Button variant="ghost" isIconOnly aria-label="收起项目场景列表" onPress={()=>setHidden(true)}><PanelLeftClose size={15}/></Button>}</div>
  <div className="project-scene-search"><Search size={14}/><Input aria-label="搜索项目场景" placeholder="名称或路径" value={search} onChange={event=>{setSearch(event.target.value);setPage(0);}}/></div>
  <nav className="project-scene-list" aria-label="选择项目场景资源">{filtered.slice(activePage*20,activePage*20+20).map(scene=>{
   const source=bindingFor(config,{type:'scenario',path:scene.reference});
   return <Button key={scene.reference} variant={scene.reference===name?'secondary':'ghost'} className="project-scene-item" aria-label={`打开项目场景 ${scene.title} · ${scene.reference}`} aria-current={scene.reference===name?'page':undefined} isDisabled={pending||busy} onPress={()=>choose(scene.reference)}><span><FileJson size={14}/><strong>{source?.name??scene.title}</strong>{source&&<Link2 size={12} aria-label="引用公共资源"/>}</span><small title={scene.reference}>{scene.reference}</small>{scene.issue&&<small className="warning">格式待修正</small>}</Button>;
  })}{!filtered.length&&<p className="hint">{search?'没有匹配的场景。':'还没有项目场景。'}</p>}</nav>
  {pages>1&&<PageNavigation label="项目场景分页" page={activePage} pageCount={pages} onPageChange={setPage} compact isDisabled={pending||busy}/>}
 </aside>;
 const heading=<div className="shared-scene-document-title">{!fullscreen&&(hidden||narrow)&&<Button variant="ghost" isIconOnly aria-label="展开项目场景列表" onPress={()=>narrow?setListOpen(true):setHidden(false)}><PanelLeftOpen size={16}/></Button>}<h3 title={`${title}\n${name}`}>{title}</h3></div>;
 const actions=<div className="shared-scene-document-actions">
  <Button variant="ghost" isIconOnly aria-label="场景资源信息" title="资源路径、来源与引用" isDisabled={busy} onPress={()=>setInfo(true)}><Info size={16}/></Button>
  <Dropdown><Button variant="ghost" isIconOnly aria-label="更多项目场景操作" isDisabled={busy||pending}><MoreHorizontal size={16}/></Button><Dropdown.Popover placement="bottom end"><Dropdown.Menu aria-label="更多项目场景操作" onAction={key=>{if(key==='copy')onCopy();else if(key==='import')onImport();else if(key==='export')onExport();else if(key==='remove')setRemove(true);}}>
   <Dropdown.Item id="copy" textValue="复制为项目场景"><Copy size={14}/>复制为项目场景</Dropdown.Item>
   <Dropdown.Item id="import" textValue="导入并替换当前场景" isDisabled={Boolean(binding)}><FileInput size={14}/>导入并替换当前场景</Dropdown.Item>
   <Dropdown.Item id="export" textValue="导出场景 JSON"><FileOutput size={14}/>导出场景 JSON</Dropdown.Item>
   <Dropdown.Item id="remove" textValue="移除资源" isDisabled={Boolean(binding)||!current||uses>0}><Trash2 size={14} className="text-danger"/><Label className="text-danger">移除资源</Label></Dropdown.Item>
  </Dropdown.Menu></Dropdown.Popover></Dropdown>
  <Button variant="ghost" isIconOnly aria-label={fullscreen?'退出满屏编辑':'满屏编辑'} title={fullscreen?'退出满屏编辑 · Esc':'满屏编辑'} isDisabled={busy} onPress={()=>setPresentation(fullscreen?'closing':'opening')}>{fullscreen?<Minimize2 size={16}/>:<Maximize2 size={16}/>}</Button>
 </div>;
 const sceneDocument=<section ref={documentRoot} className="shared-scene-editor shared-scene-document project-scene-document" aria-label="项目场景编辑">
  {binding&&<Alert status="warning" role="status" aria-label="公共场景只读提示" className="project-scene-reference"><Alert.Indicator><LockKeyhole size={18}/></Alert.Indicator><Alert.Content><div className="project-scene-reference-heading"><Alert.Title>只读场景</Alert.Title><Button variant="ghost" tone="warning" size="sm" title={`${binding.name} · v${binding.revision}`} onPress={()=>onLibrary(binding.resourceId,'scenario')}><Link2 size={13}/><span>{binding.name} · v{binding.revision}</span></Button></div><Alert.Description>此项目固定引用公共场景，无法直接修改。需要修改请先复制；公共资源更新不会自动同步。</Alert.Description></Alert.Content><Button variant="secondary" tone="warning" size="sm" isDisabled={busy||pending} onPress={onCopy}><Copy size={14}/>复制到项目编辑</Button></Alert>}
  <div className="shared-scene-document-body" inert={busy}><ViewScrollBoundary><ScenarioEditor key={name} fill compact defaultStep headingStart={heading} headingActions={actions} label="场景资源原文" filename={name} value={content} readOnly={Boolean(binding)} onChange={onChange} onPendingChange={onPendingChange}/></ViewScrollBoundary></div>
  <footer className="shared-scene-document-footer project-scene-footer"><ScenarioTextDiagnostics compact content={content} onGuide={()=>{setPresentation('inline');onGuide();}}/><code title={name}>{name}</code><span className="project-scene-save-note">{current?`${uses} 处使用 · ${dirty?'项目草稿未保存':'已保存到项目'}`:'尚未写入项目草稿'}</span>{fullscreen?<Button variant="primary" tone="success" isDisabled={busy||pending||!dirty} onPress={onSave}><Save size={14}/>保存项目修订</Button>:<span className="shared-scene-version-note">修改后在顶部保存项目</span>}</footer>
 </section>;
 return <div ref={layout} className={`project-scene-layout${hidden||narrow?' is-navigator-hidden':''}`} style={{'--project-scene-list-width':`${listWidth}px`} as CSSProperties}>
  {!hidden&&!narrow&&<>{navigator}<EditorPaneResize label="项目场景列表宽度" value={listWidth} onChange={setListWidth} min={160} max={280} initial={200}/></>}
  {!hasScene?<div className="shared-scene-empty"><Waypoints size={30}/><strong>为项目准备交互场景</strong><p>新建并编排步骤，或从公共资源引用已有场景。添加后可在终端配置中分配给各组。</p><Button variant="primary" onPress={onCreate}>新建第一个场景</Button></div>:!transitioning&&!fullscreen?sceneDocument:null}
  {fullscreen&&<Modal.Backdrop isOpen isDismissable={false} isKeyboardDismissDisabled={busy} onOpenChange={open=>{if(!open&&!busy)setPresentation('closing');}}><Modal.Container size="full" scroll="inside"><Modal.Dialog className="shared-scene-fullscreen project-scene-fullscreen" data-project-scene-fullscreen="" aria-label={`满屏编辑 · ${title}`}>{sceneDocument}</Modal.Dialog></Modal.Container></Modal.Backdrop>}
  <Drawer.Backdrop isOpen={listOpen&&narrow} onOpenChange={setListOpen}><Drawer.Content placement="left"><Drawer.Dialog className="project-scene-list-drawer" aria-label="项目场景列表"><Drawer.Header><Drawer.Heading>切换项目场景</Drawer.Heading><Button variant="ghost" isIconOnly aria-label="关闭项目场景列表" onPress={()=>setListOpen(false)}><X size={16}/></Button></Drawer.Header><Drawer.Body>{navigator}</Drawer.Body></Drawer.Dialog></Drawer.Content></Drawer.Backdrop>
  <Drawer.Backdrop isOpen={info} onOpenChange={setInfo}><Drawer.Content placement="right"><Drawer.Dialog className="project-scene-info" aria-label="场景资源信息"><Drawer.Header><Drawer.Heading>场景资源信息</Drawer.Heading><Button variant="ghost" isIconOnly aria-label="关闭场景资源信息" onPress={()=>setInfo(false)}><X size={16}/></Button></Drawer.Header><Drawer.Body>
   <Label>项目内资源路径<Input aria-label="场景资源路径" value={name} disabled={Boolean(binding)||pending||busy} onChange={event=>onEditPath(event.target.value)}/></Label><p className="hint">路径用于项目内引用。更换路径后写入草稿会保留原资源，不会自动修改终端分组的场景分配。</p><Button variant="secondary" tone="accent" isDisabled={Boolean(binding)||pending||busy||!name.trim()||config.resources[name]===content} onPress={onApply}>添加 / 更新资源草稿</Button>
   <div className="project-scene-info-section"><h3>来源与版本</h3><SharedResourcePicker {...{adapter,config,onLibrary,onError}} kind="scenario" target={{type:'scenario',path:name}} allowSelection={false} onChange={(next,target)=>onConfigChange(next,target?.type==='scenario'?target.path:undefined)}/>{!binding&&<p className="hint">这是项目内可编辑的场景，修改随项目修订保存。</p>}</div>
   <div className="project-scene-info-section"><h3>使用与生效</h3><p className="hint">当前草稿有 {uses} 处使用此场景。引用位置可在“场景引用”页查看；运行中的终端继续使用启动时的冻结配置。</p>{uses>0&&<p className="hint">移除资源前，请先调整这些引用。</p>}{binding&&<p className="hint">解除引用后可直接编辑此路径；复制则保留原引用，并创建独立的项目场景。</p>}</div>
  </Drawer.Body><Drawer.Footer><Button onPress={()=>setInfo(false)}>返回编排</Button></Drawer.Footer></Drawer.Dialog></Drawer.Content></Drawer.Backdrop>
  <Modal.Backdrop isOpen={remove} onOpenChange={setRemove}><Modal.Container><Modal.Dialog aria-label="移除项目场景"><Modal.Header><Modal.Heading>移除此项目场景？</Modal.Heading></Modal.Header><Modal.Body><p>将从项目草稿中移除 {title}，保存后生效。</p><code>{name}</code></Modal.Body><Modal.Footer><Button variant="ghost" onPress={()=>setRemove(false)}>取消</Button><Button variant="danger" isDisabled={busy||pending||Boolean(binding)||uses>0} onPress={()=>{onRemove();setRemove(false);}}>移除资源</Button></Modal.Footer></Modal.Dialog></Modal.Container></Modal.Backdrop>
 </div>;
}

import {useWorkbenchTranslation} from './localization-react';
import {formatNumber,translate as t} from './localization.ts';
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
 useWorkbenchTranslation();
 const {adapter,config,name,content,pending,busy,dirty,uses,onSelect,onChange,onEditPath,onApply,onCopy,onRemove,onImport,onExport,onSave,onPendingChange,onGuide,onCreate,onLibrary,onError,onConfigChange}=props;
 const layout=useRef<HTMLDivElement>(null),documentRoot=useRef<HTMLElement>(null),restoreFocus=useRef(false);
 const [width,setWidth]=useState(0),[info,setInfo]=useState(false),[remove,setRemove]=useState(false),[listOpen,setListOpen]=useState(false);
 const [presentation,setPresentation]=useState<SceneEditorPresentation>('inline');
 const [hidden,setHidden]=useViewState('projectSceneListHidden',false),[listWidth,setListWidth]=useViewState('projectSceneListWidth',200);
 const [search,setSearch]=useViewState('projectSceneSearch',''),[page,setPage]=useViewState('projectScenePage',0);
 const binding=bindingFor(config,{type:'scenario',path:name});
 const scenes=projectScenarioChoices(config.resources);
 const current=scenes.find(scene=>scene.reference===name),hasScene=Boolean(current||content),narrow=width>0&&width<980;
 const title=binding?.name??current?.title??(name.split('/').at(-1)||t('scenarios:workspace.unnamed'));
 const filtered=useMemo(()=>scenes.filter(scene=>`${scene.title} ${scene.reference}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())),[scenes,search]);
 const pages=Math.ceil(filtered.length/20),activePage=Math.min(page,Math.max(0,pages-1));
 const fullscreen=presentation==='fullscreen',transitioning=presentation==='opening'||presentation==='closing';
 useLayoutEffect(()=>{const element=layout.current;if(!element)return;setWidth(element.clientWidth);const observer=new ResizeObserver(entries=>setWidth(entries[0].contentRect.width));observer.observe(element);return()=>observer.disconnect();},[]);
 // Flush editor/CodeMirror view refs before moving the single editor into the modal.
 useLayoutEffect(()=>{if(presentation==='opening')setPresentation('fullscreen');else if(presentation==='closing'){restoreFocus.current=true;setPresentation('inline');}else if(presentation==='inline'&&restoreFocus.current){restoreFocus.current=false;documentRoot.current?.querySelector<HTMLButtonElement>('[data-scene-fullscreen-toggle]')?.focus({preventScroll:true});}},[presentation]);
 useEffect(()=>{if(!fullscreen)return;const key=(event:KeyboardEvent)=>{if(!(event.metaKey||event.ctrlKey)||event.key.toLowerCase()!=='s')return;event.preventDefault();if(event.repeat||document.querySelector('[role=menu],[role=listbox]')||event.target instanceof Element&&event.target.closest('[role=dialog]')?.getAttribute('data-project-scene-fullscreen')===null)return;if(dirty&&!busy&&!pending)onSave();};window.addEventListener('keydown',key,true);return()=>window.removeEventListener('keydown',key,true);},[fullscreen,dirty,busy,pending,onSave]);
 const choose=(path:string)=>{if(pending||busy)return;onSelect(path);setListOpen(false);};
 const navigator=<aside className="project-scene-navigator" aria-label={t('scenarios:workspace.list')}>
  <div className="project-scene-list-heading"><strong><Waypoints size={14}/>{t('scenarios:workspace.projectScenarios')}</strong><Chip size="sm" variant="soft">{formatNumber(scenes.length)}</Chip>{!narrow&&<Button variant="ghost" isIconOnly aria-label={t('scenarios:workspace.collapseList')} onPress={()=>setHidden(true)}><PanelLeftClose size={15}/></Button>}</div>
  <div className="wb-search-input project-scene-search"><Search size={14} aria-hidden="true"/><Input aria-label={t('scenarios:workspace.search')} placeholder={t('scenarios:workspace.searchPlaceholder')} value={search} onChange={event=>{setSearch(event.target.value);setPage(0);}}/></div>
  <nav className="project-scene-list" aria-label={t('scenarios:workspace.selectResource')}>{filtered.slice(activePage*20,activePage*20+20).map(scene=>{
   const source=bindingFor(config,{type:'scenario',path:scene.reference});
   return <Button key={scene.reference} variant={scene.reference===name?'secondary':'ghost'} className="project-scene-item" aria-label={t('scenarios:workspace.open',{title:scene.title,path:scene.reference})} aria-current={scene.reference===name?'page':undefined} isDisabled={pending||busy} onPress={()=>choose(scene.reference)}><span><FileJson size={14}/><strong>{source?.name??scene.title}</strong>{source&&<Link2 size={12} aria-label={t('scenarios:workspace.sharedReference')}/>}</span><small title={scene.reference}>{scene.reference}</small>{scene.issue&&<small className="warning">{t('scenarios:workspace.invalid')}</small>}</Button>;
  })}{!filtered.length&&<p className="hint">{search?t('scenarios:workspace.noMatch'):t('scenarios:workspace.empty')}</p>}</nav>
  {pages>1&&<PageNavigation label={t('scenarios:workspace.pagination')} page={activePage} pageCount={pages} onPageChange={setPage} compact isDisabled={pending||busy}/>}
 </aside>;
 const heading=<div className="shared-scene-document-title">{!fullscreen&&(hidden||narrow)&&<Button variant="ghost" isIconOnly aria-label={t('scenarios:workspace.expandList')} onPress={()=>narrow?setListOpen(true):setHidden(false)}><PanelLeftOpen size={16}/></Button>}<h3 title={`${title}\n${name}`}>{title}</h3></div>;
 const actions=<div className="shared-scene-document-actions">
  <Button variant="ghost" isIconOnly aria-label={t('scenarios:workspace.resourceInfo')} title={t('scenarios:workspace.resourceInfoHint')} isDisabled={busy} onPress={()=>setInfo(true)}><Info size={16}/></Button>
  <Dropdown><Button variant="ghost" isIconOnly aria-label={t('scenarios:workspace.more')} isDisabled={busy||pending}><MoreHorizontal size={16}/></Button><Dropdown.Popover placement="bottom end"><Dropdown.Menu aria-label={t('scenarios:workspace.more')} onAction={key=>{if(key==='copy')onCopy();else if(key==='import')onImport();else if(key==='export')onExport();else if(key==='remove')setRemove(true);}}>
   <Dropdown.Item id="copy" textValue={t('scenarios:workspace.copy')}><Copy size={14}/>{t('scenarios:workspace.copy')}</Dropdown.Item>
   <Dropdown.Item id="import" textValue={t('scenarios:workspace.replace')} isDisabled={Boolean(binding)}><FileInput size={14}/>{t('scenarios:workspace.replace')}</Dropdown.Item>
   <Dropdown.Item id="export" textValue={t('scenarios:workspace.export')}><FileOutput size={14}/>{t('scenarios:workspace.export')}</Dropdown.Item>
   <Dropdown.Item id="remove" textValue={t('scenarios:workspace.remove')} isDisabled={Boolean(binding)||!current||uses>0}><Trash2 size={14} className="text-danger"/><Label className="text-danger">{t('scenarios:workspace.remove')}</Label></Dropdown.Item>
  </Dropdown.Menu></Dropdown.Popover></Dropdown>
  <Button variant="ghost" isIconOnly data-scene-fullscreen-toggle aria-label={fullscreen?t('scenarios:workspace.exitFullscreen'):t('scenarios:workspace.fullscreen')} title={fullscreen?t('scenarios:workspace.exitHint'):t('scenarios:workspace.fullscreen')} isDisabled={busy} onPress={()=>setPresentation(fullscreen?'closing':'opening')}>{fullscreen?<Minimize2 size={16}/>:<Maximize2 size={16}/>}</Button>
 </div>;
 const sceneDocument=<section ref={documentRoot} className="shared-scene-editor shared-scene-document project-scene-document" aria-label={t('scenarios:workspace.projectEditor')}>
  {binding&&<Alert status="warning" role="status" aria-label={t('scenarios:workspace.readonlyNotice')} className="project-scene-reference"><Alert.Indicator><LockKeyhole size={18}/></Alert.Indicator><Alert.Content><div className="project-scene-reference-heading"><Alert.Title>{t('scenarios:workspace.readonly')}</Alert.Title><Button variant="ghost" tone="warning" size="sm" title={`${binding.name} · v${binding.revision}`} onPress={()=>onLibrary(binding.resourceId,'scenario')}><Link2 size={13}/><span>{binding.name} · v{binding.revision}</span></Button></div><Alert.Description>{t('scenarios:workspace.readonlyNote')}</Alert.Description></Alert.Content><Button variant="secondary" tone="warning" size="sm" isDisabled={busy||pending} onPress={onCopy}><Copy size={14}/>{t('scenarios:workspace.copyToEdit')}</Button></Alert>}
  <div className="shared-scene-document-body" inert={busy}><ViewScrollBoundary><ScenarioEditor key={name} fill compact defaultStep headingStart={heading} headingActions={actions} label={t('scenarios:workspace.source')} filename={name} value={content} readOnly={Boolean(binding)} onChange={onChange} onPendingChange={onPendingChange}/></ViewScrollBoundary></div>
  <footer className="shared-scene-document-footer project-scene-footer"><ScenarioTextDiagnostics compact content={content} onGuide={()=>{setPresentation('inline');onGuide();}}/><code title={name}>{name}</code><span className="project-scene-save-note">{current?t(dirty?'scenarios:workspace.usageUnsaved':'scenarios:workspace.usageSaved',{count:uses}):t('scenarios:workspace.notAdded')}</span>{fullscreen?<Button variant="primary" tone="success" isDisabled={busy||pending||!dirty} onPress={onSave}><Save size={14}/>{t('scenarios:workspace.saveProject')}</Button>:<span className="shared-scene-version-note">{t('scenarios:workspace.saveHint')}</span>}</footer>
 </section>;
 return <div ref={layout} className={`project-scene-layout${hidden||narrow?' is-navigator-hidden':''}`} style={{'--project-scene-list-width':`${listWidth}px`} as CSSProperties}>
  {!hidden&&!narrow&&<>{navigator}<EditorPaneResize label={t('scenarios:workspace.listWidth')} value={listWidth} onChange={setListWidth} min={160} max={280} initial={200}/></>}
  {!hasScene?<div className="shared-scene-empty"><Waypoints size={30}/><strong>{t('scenarios:workspace.prepare')}</strong><p>{t('scenarios:workspace.prepareNote')}</p><Button variant="primary" onPress={onCreate}>{t('scenarios:workspace.createFirst')}</Button></div>:!transitioning&&!fullscreen?sceneDocument:null}
  {fullscreen&&<Modal.Backdrop isOpen isDismissable={false} isKeyboardDismissDisabled={busy} onOpenChange={open=>{if(!open&&!busy)setPresentation('closing');}}><Modal.Container size="full" scroll="inside"><Modal.Dialog className="shared-scene-fullscreen project-scene-fullscreen" data-project-scene-fullscreen="" aria-label={t('scenarios:workspace.fullscreenNamed',{title:title})}>{sceneDocument}</Modal.Dialog></Modal.Container></Modal.Backdrop>}
  <Drawer.Backdrop isOpen={listOpen&&narrow} onOpenChange={setListOpen}><Drawer.Content placement="left"><Drawer.Dialog className="project-scene-list-drawer" aria-label={t('scenarios:workspace.list')}><Drawer.Header><Drawer.Heading>{t('scenarios:workspace.switch')}</Drawer.Heading><Button variant="ghost" isIconOnly aria-label={t('scenarios:workspace.closeList')} onPress={()=>setListOpen(false)}><X size={16}/></Button></Drawer.Header><Drawer.Body>{navigator}</Drawer.Body></Drawer.Dialog></Drawer.Content></Drawer.Backdrop>
  <Drawer.Backdrop isOpen={info} onOpenChange={setInfo}><Drawer.Content placement="right"><Drawer.Dialog className="project-scene-info" aria-label={t('scenarios:workspace.resourceInfo')}><Drawer.Header><Drawer.Heading>{t('scenarios:workspace.resourceInfo')}</Drawer.Heading><Button variant="ghost" isIconOnly aria-label={t('scenarios:workspace.closeInfo')} onPress={()=>setInfo(false)}><X size={16}/></Button></Drawer.Header><Drawer.Body>
   <Label>{t('scenarios:workspace.path')}<Input aria-label={t('scenarios:workspace.pathLabel')} value={name} disabled={Boolean(binding)||pending||busy} onChange={event=>onEditPath(event.target.value)}/></Label><p className="hint">{t('scenarios:workspace.pathNote')}</p><Button variant="secondary" tone="accent" isDisabled={Boolean(binding)||pending||busy||!name.trim()||config.resources[name]===content} onPress={onApply}>{t('scenarios:workspace.applyDraft')}</Button>
   <div className="project-scene-info-section"><h3>{t('scenarios:workspace.sourceVersion')}</h3><SharedResourcePicker {...{adapter,config,onLibrary,onError}} kind="scenario" target={{type:'scenario',path:name}} allowSelection={false} onChange={(next,target)=>onConfigChange(next,target?.type==='scenario'?target.path:undefined)}/>{!binding&&<p className="hint">{t('scenarios:workspace.editableNote')}</p>}</div>
   <div className="project-scene-info-section"><h3>{t('scenarios:workspace.usage')}</h3><p className="hint">{t('scenarios:workspace.usageNote',{count:uses})}</p>{uses>0&&<p className="hint">{t('scenarios:workspace.removeNote')}</p>}{binding&&<p className="hint">{t('scenarios:workspace.detachNote')}</p>}</div>
  </Drawer.Body><Drawer.Footer><Button onPress={()=>setInfo(false)}>{t('scenarios:workspace.back')}</Button></Drawer.Footer></Drawer.Dialog></Drawer.Content></Drawer.Backdrop>
  <Modal.Backdrop isOpen={remove} onOpenChange={setRemove}><Modal.Container><Modal.Dialog aria-label={t('scenarios:workspace.removeTitle')}><Modal.Header><Modal.Heading>{t('scenarios:workspace.removeQuestion')}</Modal.Heading></Modal.Header><Modal.Body><p>{t('scenarios:workspace.removeConfirm',{title:title})}</p><code>{name}</code></Modal.Body><Modal.Footer><Button variant="ghost" onPress={()=>setRemove(false)}>{t('scenarios:workspace.cancel')}</Button><Button variant="danger" isDisabled={busy||pending||Boolean(binding)||uses>0} onPress={()=>{onRemove();setRemove(false);}}>{t('scenarios:workspace.remove')}</Button></Modal.Footer></Modal.Dialog></Modal.Container></Modal.Backdrop>
 </div>;
}

import {createContext,useCallback,useContext,useEffect,useId,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {Table} from '@heroui/react/table';
import {Chip} from '@heroui/react/chip';
import {Alert} from '@heroui/react/alert';
import {TextField} from '@heroui/react/textfield';
import {InputGroup} from '@heroui/react/input-group';
import {Fieldset} from '@heroui/react/fieldset';
import {Description} from '@heroui/react/description';
import {BookOpen,ChevronDown,ChevronUp,FilePlus2,Globe2,Link2,RefreshCw,Save,Server,Trash2,Waypoints,X} from 'lucide-react';
import type {ProjectDetails,SharedResourceData,SharedResourceDetails,SharedResourceKind,SharedResourcePage,SharedResourceUpdatePreview,SharedResourceUsagePage} from './contracts';
import {hostError} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {Button,Checkbox,Details,Input,Label} from './ui';
import {ProjectToolTabs} from './project-tool-tabs';
import {PageNavigation} from './page-navigation';
import {CodeEditor} from './code-editor';
import {CodeDiff} from './code-diff';
import {formatDateTime as formatTimestamp} from './display-time';
import {ScenarioAuthoringGuide,ScenarioTemplateForm,ScenarioTextDiagnostics} from './scenario-authoring-ui';
import {ScenarioEditor} from './scenario-editor';
import {createScenarioTemplate,newBlankScenario,newScenarioTemplate,type ScenarioTemplateDraft} from './scenario-authoring';
import {targetLabel} from './shared-resource-state';
import {ExpandableTableRow} from './expandable-table-row';
import './shared-resources.css';

interface ResourceForm {id?:string;revision?:number;name:string;description:string;kind:SharedResourceKind;host:string;tcpPort:string;udpPort:string;content:string}
export interface ResourceLibraryState {kind?:SharedResourceKind;offset?:number;selected?:string;form?:ResourceForm;template?:ScenarioTemplateDraft;guide?:boolean;editors?:Record<string,ResourceForm>}
function resourceForm(resource:SharedResourceDetails):ResourceForm {
 const data=resource.data;
 return {id:resource.id,revision:resource.revision,name:resource.name,description:resource.description,kind:resource.kind,host:data.kind==='server'?data.host:'',tcpPort:data.kind==='server'&&data.tcpPort?String(data.tcpPort):'',udpPort:data.kind==='server'&&data.udpPort?String(data.udpPort):'',content:data.kind==='scenario'?data.content:''};
}
const tools=[['server','测试服务器'],['scenario','场景库']] as const;
// Collection cells are rendered from a separately committed snapshot. Controlled
// inputs read live state directly so React never restores stale text and resets
// the caret while the collection is catching up with an input event.
const ExpandedResourceContext=createContext<{resourceId:string|undefined;content:ReactNode}|null>(null);
function ExpandedResourcePanel({resourceId}:{resourceId:string}){
 const panel=useContext(ExpandedResourceContext);
 return panel?.resourceId===resourceId?panel.content:null;
}
export function SharedResourceLibrary({adapter,state,setState,dirtyProjects,onUpdated,onOpenProject}:{adapter:ProjectAdapter;state:ResourceLibraryState;setState:(patch:Partial<ResourceLibraryState>)=>void;dirtyProjects:readonly string[];onUpdated:(projects:ProjectDetails[])=>void;onOpenProject:(id:string,name:string)=>void}){
 const selected=state.selected,creating=Boolean(state.form&&!state.form.id);
 const form=creating?state.form:selected?(state.form?.id===selected?state.form:state.editors?.[selected]):undefined;
 const kind=(creating?form?.kind:state.kind)??form?.kind??'server',offset=state.offset??0;
 const stateRef=useRef(state);stateRef.current=state;const pendingEditor=useRef<string|undefined>(undefined);
 const table=useRef<HTMLDivElement>(null),reveal=useRef(false),panelId=useId();
 const attachPanel=useCallback((node:HTMLElement|null)=>{if(node&&reveal.current){node.querySelector('input,button')?.scrollIntoView({block:'nearest',inline:'nearest'});reveal.current=false;}},[]);
 const selectResource=(id:string)=>{if(busy)return;pendingEditor.current=id;reveal.current=true;setState({selected:id,template:undefined,guide:false});setUsagePage(0);};
 const closeResource=()=>{if(busy)return;pendingEditor.current=undefined;const id=selected;setState({selected:undefined});Array.from(table.current?.querySelectorAll<HTMLButtonElement>('button[data-resource-toggle]')??[]).find(button=>button.dataset.resourceToggle===id)?.focus({preventScroll:true});};
 const [page,setPage]=useState<SharedResourcePage>(),[resource,setResource]=useState<SharedResourceDetails>(),[usage,setUsage]=useState<SharedResourceUsagePage>(),[usagePage,setUsagePage]=useState(0),[checked,setChecked]=useState<string[]>([]),[preview,setPreview]=useState<SharedResourceUpdatePreview>(),[version,setVersion]=useState(''),[deleteOpen,setDeleteOpen]=useState(false),[busy,setBusy]=useState(false),[formPending,setFormPending]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[generation,setGeneration]=useState(0),[inspecting,setInspecting]=useState(false);
 const refresh=()=>setGeneration(value=>value+1);
 const work=async(action:()=>Promise<void>)=>{setBusy(true);setError('');try{await action();}catch(error){setError(hostError(error).message);}finally{setBusy(false);}};
 useEffect(()=>{let stale=false;setPage(undefined);void adapter.call('sharedResourceList',{kind,offset,limit:20}).then(value=>{if(!stale){setPage(value);if(value.offset!==offset)setState({offset:value.offset});}}).catch(e=>{if(!stale)setError(hostError(e).message);});return()=>{stale=true;};},[adapter,kind,offset,generation]);
 useEffect(()=>{let stale=false;setResource(undefined);setPreview(undefined);setChecked([]);setDeleteOpen(false);setInspecting(false);if(!selected)return;void adapter.call('sharedResourceGet',{resourceId:selected}).then(value=>{if(!stale){setResource(value);setVersion(String(value.revision));if(pendingEditor.current===value.id&&!value.deleted){pendingEditor.current=undefined;setState({editors:{...stateRef.current.editors,[value.id]:stateRef.current.editors?.[value.id]??resourceForm(value)}});}}}).catch(e=>{if(!stale)setError(hostError(e).message);});return()=>{stale=true;};},[adapter,selected,generation]);
 useEffect(()=>{let stale=false;setUsage(undefined);setPreview(undefined);setChecked([]);if(!selected)return;void adapter.call('sharedResourceUsage',{resourceId:selected,offset:usagePage*20,limit:20}).then(value=>{if(!stale){setUsage(value);setUsagePage(value.offset/20);}}).catch(e=>{if(!stale)setError(hostError(e).message);});return()=>{stale=true;};},[adapter,selected,usagePage,generation]);
 const setForm=(next:ResourceForm)=>setState(next.id?{editors:{...stateRef.current.editors,[next.id]:next}}:{form:next});
 const change=(patch:Partial<ResourceForm>)=>setForm({...form!,...patch});
 const cancelEdit=()=>{const editors={...stateRef.current.editors};if(form?.id)delete editors[form.id];setState({form:undefined,editors,template:undefined,guide:false});};
 const create=()=>{setState({form:{name:'',description:'',kind,host:'127.0.0.1',tcpPort:'3927',udpPort:'3721',content:kind==='scenario'?newBlankScenario({}).content:''},guide:false,template:undefined});setError('');};
 const edit=()=>{if(resource&&!resource.deleted&&resource.revision===resource.latestRevision){setForm(stateRef.current.editors?.[resource.id]??resourceForm(resource));setInspecting(false);}};
 const save=()=>void work(async()=>{if(!form)return;const data:SharedResourceData=form.kind==='server'?{kind:'server',host:form.host,tcpPort:form.tcpPort?Number(form.tcpPort):null,udpPort:form.udpPort?Number(form.udpPort):null}:{kind:'scenario',content:form.content};
  const result=form.id?await adapter.call('sharedResourceSave',{resourceId:form.id,expectedRevision:form.revision!,name:form.name,description:form.description,data}):await adapter.call('sharedResourceCreate',{name:form.name,description:form.description,data});
  const editors={...stateRef.current.editors};delete editors[result.id];setState({form:undefined,editors,selected:result.id,template:undefined,guide:false});setNotice(`已保存 ${result.name} · v${result.revision}。已有项目保留原版本。`);refresh();
 });
 const portsValid=!form||form.kind!=='server'||[form.tcpPort,form.udpPort].every(value=>!value||/^\d+$/.test(value)&&Number(value)>0&&Number(value)<=65535)&&(Boolean(form.tcpPort)||Boolean(form.udpPort));
 const chosen=usage?.entries.filter(project=>checked.includes(project.projectId))??[];
 const dirtyChosen=chosen.some(project=>dirtyProjects.includes(project.projectId));
 const updatePreview=()=>void work(async()=>{if(!resource)return;setPreview(await adapter.call('sharedResourceUpdatesPreview',{resourceId:resource.id,revision:resource.revision,projects:chosen.map(project=>({projectId:project.projectId,revision:project.projectRevision}))}));});
 const usagePanel=resource&&resource.id===selected&&(<section className="shared-resource-usage" aria-label="公共资源项目引用">
      <div className="shared-resource-usage-heading"><h3>引用此资源的项目</h3><Chip size="sm" variant="soft">{usage?.total??0} 个项目</Chip><Chip size="sm" variant="soft" color="accent">已保存 v{resource.revision}</Chip></div><p className="hint">更新使用当前查看的已保存版本 v{resource.revision}，未保存的资源编辑不会参与更新。选择要更新的项目，先预览差异，再保存项目新修订。当前工作台有未保存草稿的项目需先保存或放弃草稿。</p><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label="资源引用项目"><Table.Header><Table.Column isRowHeader>项目</Table.Column><Table.Column>固定引用</Table.Column><Table.Column>状态</Table.Column><Table.Column>选择更新</Table.Column></Table.Header><Table.Body>{usage?.entries.map(project=><Table.Row key={project.projectId}><Table.Cell><Button variant="ghost" onPress={()=>onOpenProject(project.projectId,project.projectName)}>{project.projectName}</Button><small className="cell-secondary">项目 r{project.projectRevision}</small></Table.Cell><Table.Cell>{project.bindings.map(binding=><div key={JSON.stringify(binding.target)}>{targetLabel(binding.target)} · v{binding.revision}</div>)}</Table.Cell><Table.Cell>{project.activeRun?'运行中，更新不影响当前任务':'已停止'}{dirtyProjects.includes(project.projectId)&&<small className="warning">有未保存草稿</small>}</Table.Cell><Table.Cell><Checkbox label={`更新项目 ${project.projectName}`} checked={checked.includes(project.projectId)} disabled={dirtyProjects.includes(project.projectId)||resource.deleted||busy} onChange={value=>{setChecked(previous=>value?[...previous,project.projectId]:previous.filter(id=>id!==project.projectId));setPreview(undefined);}}/></Table.Cell></Table.Row>)}</Table.Body></Table.Content></Table.ScrollContainer></Table><PageNavigation label="引用项目分页" page={usagePage} pageCount={Math.ceil((usage?.total??0)/20)} onPageChange={setUsagePage} summary={`共 ${usage?.total??0} 个项目`}/><Button isDisabled={busy||!chosen.length||dirtyChosen||resource.deleted} onPress={updatePreview}>预览选中项目更新到 v{resource.revision}</Button>
      {preview&&<section aria-label="公共资源更新预览"><h3>更新差异 · {preview.resource.name} v{preview.resource.revision}</h3>{preview.projects.map(project=><section key={project.projectId}><h4>{project.name} · r{project.expectedRevision} → r{project.expectedRevision+1}</h4>{project.changes.map((change,index)=><Details key={index} defaultOpen summary={targetLabel(change.target)}><CodeDiff label={`${project.name} · ${targetLabel(change.target)}差异`} beforeLabel={`${project.name} 更新前 ${index+1}`} afterLabel={`${project.name} 更新后 ${index+1}`} before={typeof change.before==='string'?change.before:JSON.stringify(change.before,null,2)} after={typeof change.after==='string'?change.after:JSON.stringify(change.after,null,2)}/></Details>)}</section>)}<p className="hint">保存配置修订，不启动、停止或切换正在运行的终端。任何项目发生并发修改时，整组更新都会拒绝。</p><Button className="primary" isDisabled={busy||dirtyChosen} onPress={()=>void work(async()=>{const projects=await adapter.call('sharedResourceUpdatesApply',{resourceId:preview.resource.id,revision:preview.resource.revision,projects:preview.projects.map(project=>({projectId:project.projectId,revision:project.expectedRevision}))});onUpdated(projects);setPreview(undefined);setNotice(`已更新 ${projects.length} 个项目的配置修订。活动任务保留原快照。`);refresh();})}>确认保存 {preview.projects.length} 个项目的新修订</Button></section>}
 </section>);
 const editor=form&&(<section ref={attachPanel} className="shared-resource-form" aria-label="公共资源编辑">
    <header className="shared-resource-editor-heading"><div><h3>{form.id?'编辑':'新建'}{form.kind==='server'?'测试服务器':'场景'}</h3><p>{form.id?'修改内容会保存为新版本，已引用的项目保留原配置。':'填写一次，供当前账号的所有项目复用。'}</p></div><div className="shared-resource-editor-tools">{form.revision&&<Chip size="sm" variant="soft" color="accent">基于 v{form.revision}</Chip>}{form.id&&<Button variant="ghost" onPress={()=>setInspecting(true)}><Link2 size={14}/>查看版本与项目引用</Button>}</div></header>
    <Fieldset className="shared-resource-fieldset"><Fieldset.Legend>基本信息</Fieldset.Legend><Fieldset.Group className="shared-resource-fields shared-resource-basic-fields">
     <TextField fullWidth variant="secondary" value={form.name} onChange={name=>change({name})}><Label>资源名称</Label><Input placeholder={form.kind==='server'?'例如：开发环境':'例如：注册与位置上报'}/></TextField>
     <TextField fullWidth variant="secondary" value={form.description} onChange={description=>change({description})}><Label>说明 <span className="muted">（可选）</span></Label><Input placeholder="用途、环境或使用注意事项"/></TextField>
    </Fieldset.Group></Fieldset>
    {form.kind==='server'?<Fieldset className="shared-resource-fieldset"><Fieldset.Legend>连接地址</Fieldset.Legend><Fieldset.Group className="shared-resource-fields shared-resource-connection-fields">
     <TextField fullWidth variant="secondary" value={form.host} onChange={host=>change({host})}><Label>主机 / IP</Label><InputGroup fullWidth><InputGroup.Prefix><Globe2 size={16}/></InputGroup.Prefix><InputGroup.Input placeholder="127.0.0.1 或服务器域名"/></InputGroup></TextField>
     <TextField fullWidth variant="secondary" value={form.tcpPort} onChange={tcpPort=>change({tcpPort})}><Label>TCP 端口</Label><InputGroup fullWidth><InputGroup.Prefix><Chip size="sm" variant="soft" color="accent">TCP</Chip></InputGroup.Prefix><InputGroup.Input inputMode="numeric" placeholder="例如 3927"/></InputGroup></TextField>
     <TextField fullWidth variant="secondary" value={form.udpPort} onChange={udpPort=>change({udpPort})}><Label>UDP 端口</Label><InputGroup fullWidth><InputGroup.Prefix><Chip size="sm" variant="soft" color="warning">UDP</Chip></InputGroup.Prefix><InputGroup.Input inputMode="numeric" placeholder="例如 3721"/></InputGroup></TextField>
    </Fieldset.Group><Description className={portsValid?'':'warning'}>{portsValid?'至少填写一个端口，范围 1～65535；终端分组按 TCP / UDP 使用对应端口。':'请填写至少一个有效端口（1～65535）。'} {adapter.kind==='web'?'127.0.0.1 指运行模拟器的服务器。':'127.0.0.1 指本机。'}</Description></Fieldset>:<div className="shared-resource-scene-fields">
      {state.guide?<><Button onPress={()=>setState({guide:false})}>返回场景编辑</Button><ScenarioAuthoringGuide onCreate={()=>setState({guide:false,template:newScenarioTemplate({})})}/></>:state.template?<ScenarioTemplateForm destination="library" value={state.template} onChange={template=>setState({template})} resources={{}} versions={[]} onCreate={()=>{const template=state.template!;setForm({...form,name:form.name||template.name,content:createScenarioTemplate(template)});setState({template:undefined});}} onCancel={()=>setState({template:undefined})} onGuide={()=>setState({guide:true})}/>:<><div className="project-section-toolbar"><Button isDisabled={formPending} onPress={()=>setState({template:newScenarioTemplate({})})}>从模板开始</Button><Button onPress={()=>setState({guide:true})}><BookOpen size={13}/>编写指南</Button><Button onPress={()=>void work(async()=>{const file=await adapter.openFile();if(file)change({content:file.content});})}>导入 JSON</Button></div><ScenarioEditor key={form.id??"new-scene"} label="公共场景原文" value={form.content} onChange={content=>change({content})} onPendingChange={setFormPending}/><ScenarioTextDiagnostics content={form.content} onGuide={()=>setState({guide:true})}/></>}
     </div>}
     <footer className="shared-resource-editor-footer"><span className="shared-resource-save-note">{form.revision?<><Chip size="sm" variant="soft" color="accent">v{form.revision} → v{form.revision+1}</Chip><span>保存后可按需更新项目引用</span></>:<span>保存后即可在项目中选择引用</span>}</span><div className="shared-resource-editor-tools"><Button variant="ghost" onPress={cancelEdit}>取消编辑</Button><Button className="primary" onPress={save} isDisabled={busy||formPending||!form.name.trim()||!portsValid||form.kind==='scenario'&&!form.content}><Save size={13}/>保存{form.revision?`为 v${form.revision+1}`:'公共资源'}</Button></div></footer>
    {form.id&&usagePanel}
    </section>);
 const detail=resource&&(<section ref={attachPanel} className="shared-resource-detail" aria-label="公共资源详情"><div className="project-section-toolbar"><h3>{resource.name} · v{resource.revision}{resource.deleted?' · 已删除':''}</h3><Button onPress={edit} isDisabled={resource.deleted||busy||resource.revision!==resource.latestRevision}>编辑资源</Button><Button className="danger" onPress={()=>setDeleteOpen(true)} isDisabled={resource.deleted||busy}><Trash2 size={13}/>删除资源</Button><Button variant="ghost" onPress={closeResource}>收起详情</Button></div><p>{resource.description}</p>
      <div className="shared-resource-version"><TextField variant="secondary" value={version} onChange={setVersion}><Label>查看版本</Label><Input inputMode="numeric"/></TextField><Button isDisabled={busy||!/^\d+$/.test(version)||Number(version)<1||Number(version)>resource.latestRevision} onPress={()=>void work(async()=>{setPreview(undefined);setResource(await adapter.call('sharedResourceGet',{resourceId:resource.id,revision:Number(version)}));})}>读取历史版本</Button><span className="hint">最新 v{resource.latestRevision}；选择版本后可预览更新到项目。</span></div>
      {resource.data.kind==='server'?<dl className="shared-resource-facts"><div><dt>服务器主机</dt><dd><code>{resource.data.host}</code></dd></div><div><dt><Chip size="sm" variant="soft" color="accent">TCP</Chip></dt><dd><code>{resource.data.tcpPort??'未配置'}</code></dd></div><div><dt><Chip size="sm" variant="soft" color="warning">UDP</Chip></dt><dd><code>{resource.data.udpPort??'未配置'}</code></dd></div></dl>:<><p className="hint">可兼容 {resource.compatibleVersions.join(' / ')}，分组实际参数以项目预检为准。</p><CodeEditor label="公共场景预览" value={resource.data.content} readOnly rows={12}/></>}
      {deleteOpen&&<div className="shared-resource-delete" role="alert"><p>删除后不再出现在选择列表。已有项目保留具体内容和固定版本，不会停止或修改活动任务。</p><Button onPress={()=>setDeleteOpen(false)}>取消删除</Button><Button className="danger" isDisabled={busy} onPress={()=>void work(async()=>{await adapter.call('sharedResourceDelete',{resourceId:resource.id,expectedRevision:resource.latestRevision});setDeleteOpen(false);setState({selected:undefined});setNotice('公共资源已删除；已有项目保留快照。');refresh();})}>确认删除公共资源</Button></div>}
      {usagePanel}
     </section>);
 return <main className="shared-resource-library" aria-label="公共资源管理">
  <header className="shared-resource-page-heading"><div><h1>公共资源</h1><p>维护常用服务器与场景，供当前账号的项目复用。</p></div><Chip size="sm" variant="soft" color="accent"><Link2 size={12}/>固定版本引用</Chip></header>
  <div className="shared-resource-content">
   {error&&<Alert status="danger" role="alert" className="shared-resource-feedback"><Alert.Indicator/><Alert.Content><Alert.Title>{error}</Alert.Title></Alert.Content><Button variant="ghost" isIconOnly aria-label="关闭错误提示" onPress={()=>setError('')}><X size={15}/></Button></Alert>}
   {notice&&<Alert status="success" role="status" className="shared-resource-feedback"><Alert.Indicator/><Alert.Content><Alert.Title>{notice}</Alert.Title></Alert.Content><Button variant="ghost" isIconOnly aria-label="关闭提示" onPress={()=>setNotice('')}><X size={15}/></Button></Alert>}
   <ProjectToolTabs className="shared-resource-views" label="公共资源类型" tabs={tools} active={kind} context={<div className="shared-resource-list-actions"><Button variant="ghost" onPress={refresh} isDisabled={busy} aria-label="刷新公共资源"><RefreshCw size={14}/>刷新</Button><Button className="primary" onPress={create} isDisabled={creating||busy}><FilePlus2 size={14}/>新建{kind==='server'?'服务器':'场景'}</Button></div>} onSelect={kind=>{if(!creating){pendingEditor.current=undefined;setState({kind,offset:0,selected:undefined,template:undefined,guide:false});setUsagePage(0);}}}>
    {creating?editor:<><ExpandedResourceContext.Provider value={{resourceId:selected,content:resource?.id===selected?(form?.id===selected&&!inspecting?editor:detail):<p role="status" className="hint">正在读取资源…</p>}}><div ref={table} className="shared-resource-table"><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label="公共资源列表" selectionMode="none">
     <Table.Header><Table.Column id="name" isRowHeader>资源名称</Table.Column><Table.Column id="version">版本</Table.Column><Table.Column id="description">说明</Table.Column><Table.Column id="updated">更新时间</Table.Column><Table.Column id="actions" aria-label="资源操作"/></Table.Header>
     <Table.Body>{[...(page?.entries??[]),...(resource&&resource.kind===kind&&!page?.entries.some(item=>item.id===resource.id)?[resource]:[])].flatMap(item=>{
      const expanded=selected===item.id;
      const toggle=()=>{if(busy)return;if(expanded)closeResource();else if(!item.deleted)selectResource(item.id);};
      const row=<ExpandableTableRow key={item.id} id={item.id} textValue={item.name} className="shared-resource-row" expanded={expanded} onToggle={toggle}>
       <Table.Cell><div className="table-cell-stack"><span className="shared-resource-name">{item.kind==='server'?<Server size={14}/>:<Waypoints size={14}/>}<strong>{item.name}</strong></span>{item.deleted&&<small>来源已删除 · 保留快照</small>}{!page?.entries.some(entry=>entry.id===item.id)&&<small>当前查看的来源 · 不在此页</small>}</div></Table.Cell>
       <Table.Cell><Chip size="sm" variant="soft" color="accent">v{item.revision}</Chip></Table.Cell><Table.Cell>{item.description||'—'}</Table.Cell><Table.Cell><time className="shared-resource-updated">{formatTimestamp(item.updatedAt)}</time></Table.Cell>
       <Table.Cell><Button variant="ghost" data-resource-toggle={item.id} isDisabled={busy} aria-label={`${expanded?'收起':'展开编辑'}资源 ${item.name}`} aria-expanded={expanded} aria-controls={expanded?panelId:undefined} onPress={toggle}>{expanded?<ChevronUp size={14}/>:<ChevronDown size={14}/>} {expanded?'收起':'展开编辑'}</Button></Table.Cell>
      </ExpandableTableRow>;
      return expanded?[row,<Table.Row key={`detail-${item.id}`} id={`detail-${item.id}`} textValue={`${item.name}的编辑与详情`} className="shared-resource-detail-row" isDisabled disabledBehavior="selection"><Table.Cell colSpan={5}><div id={panelId} className="shared-resource-row-panel"><ExpandedResourcePanel resourceId={item.id}/></div></Table.Cell></Table.Row>]:[row];
     })}</Table.Body>
    </Table.Content></Table.ScrollContainer></Table></div></ExpandedResourceContext.Provider><div className="shared-resource-list-footer"><span className="shared-resource-list-help">点击行展开 / 收起，未保存的编辑会保留</span><PageNavigation label="公共资源分页" page={offset/20} pageCount={Math.ceil((page?.total??0)/20)} onPageChange={page=>{pendingEditor.current=undefined;setState({offset:page*20,selected:undefined});}} summary={`共 ${page?.total??0} 项`} isDisabled={busy}/></div>{page?.total===0&&!resource&&<p className="hint">尚无{kind==='server'?'测试服务器':'公共场景'}，点击右上角新建。</p>}</>}

   </ProjectToolTabs>
  </div>
 </main>;
}

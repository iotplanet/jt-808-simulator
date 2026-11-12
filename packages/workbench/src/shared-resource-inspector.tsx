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

const tabs=[['versions','历史版本'],['usage','项目引用']] as const;

/** Inspect immutable saved revisions independently of the live editing draft. */
export function SharedResourceInspector({adapter,resource,dirtyProjects,onClose,onDeleted,onUpdated,onOpenProject,onNotice}:{adapter:ProjectAdapter;resource:SharedResourceDetails;dirtyProjects:readonly string[];onClose:()=>void;onDeleted:()=>void;onUpdated:(projects:ProjectDetails[])=>void;onOpenProject:(id:string,name:string)=>void;onNotice:(message:string)=>void}){
 const [active,setActive]=useViewState<'versions'|'usage'>('tab','versions');
 const [history,setHistory]=useViewState<SharedResourceDetails|undefined>('history',undefined,'data');
 const [version,setVersion]=useViewState('version',String(resource.revision));
 const [usagePage,setUsagePage]=useViewState('usagePage',0);
 const [usage,setUsage]=useViewState<SharedResourceUsagePage|undefined>(`usage:${usagePage}`,undefined,'data');
 const [checked,setChecked]=useViewState<string[]>('checked',[]);
 const [preview,setPreview]=useViewState<SharedResourceUpdatePreview|undefined>('preview',undefined,'data');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[deleteOpen,setDeleteOpen]=useState(false),[generation,setGeneration]=useState(0);
 const saved=history??resource;
 const work=async(action:()=>Promise<void>)=>{setBusy(true);setError('');try{await action();}catch(error){setError(hostError(error).message);}finally{setBusy(false);}};
 useEffect(()=>{
  if(active!=='usage')return;let stale=false;
  void adapter.call('sharedResourceUsage',{resourceId:resource.id,offset:usagePage*20,limit:20}).then(value=>{if(!stale){setUsage(value);setUsagePage(value.offset/20);}}).catch(error=>{if(!stale)setError(hostError(error).message);});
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
  onUpdated(projects);setPreview(undefined);setGeneration(value=>value+1);onNotice(`已更新 ${projects.length} 个项目的配置修订。活动任务保留原快照。`);
 });
 const remove=()=>void work(async()=>{await adapter.call('sharedResourceDelete',{resourceId:resource.id,expectedRevision:resource.latestRevision});onNotice('公共资源已删除；已有项目保留快照。');onDeleted();});
 return <Drawer.Backdrop isOpen onOpenChange={open=>{if(!open&&!busy)onClose();}} isDismissable={!busy} isKeyboardDismissDisabled={busy}>
  <Drawer.Content placement="right"><Drawer.Dialog className="shared-resource-inspector" aria-label="版本与项目引用">
   <Drawer.Header className="shared-resource-drawer-heading"><div><Drawer.Heading>版本与项目引用</Drawer.Heading><p className="hint">{resource.name} · 最新 v{resource.latestRevision}{resource.deleted?' · 来源已删除':''}</p></div><Button variant="ghost" isIconOnly aria-label="关闭版本与项目引用" isDisabled={busy} onPress={onClose}><X size={16}/></Button></Drawer.Header>
   <Drawer.Body>
    {error&&<Alert status="danger" role="alert"><Alert.Indicator/><Alert.Content><Alert.Title>{error}</Alert.Title></Alert.Content></Alert>}
    <ProjectToolTabs label="资源版本与引用" tabs={tabs} active={active} onSelect={tab=>{if(!busy){setActive(tab);setDeleteOpen(false);}}} className="shared-inspector-views" context={<Chip size="sm" variant="soft" color="accent">已保存 v{saved.revision}</Chip>}>
     {active==='versions'?<section className="shared-resource-detail" aria-label="公共资源详情">
      <div className="shared-resource-version"><TextField variant="secondary" value={version} onChange={setVersion}><Label>查看版本</Label><Input inputMode="numeric"/></TextField><Button tone="accent" onPress={readVersion} isDisabled={busy||!/^\d+$/.test(version)||Number(version)<1||Number(version)>resource.latestRevision}>读取历史版本</Button></div>
      <h3>{saved.name} · v{saved.revision}</h3>{saved.description&&<p className="hint">{saved.description}</p>}
      {saved.data.kind==='server'?<dl className="shared-resource-facts"><div><dt>服务器主机</dt><dd><code>{saved.data.host}</code></dd></div><div><dt><Chip size="sm" variant="soft" color="accent">TCP</Chip></dt><dd><code>{saved.data.tcpPort??'未配置'}</code></dd></div><div><dt><Chip size="sm" variant="soft" color="warning">UDP</Chip></dt><dd><code>{saved.data.udpPort??'未配置'}</code></dd></div></dl>:<><p className="hint">适用版本：{saved.compatibleVersions.join(' / ')}。</p><CodeEditor label="公共场景预览" value={saved.data.content} readOnly rows={12}/></>}
      <p className="hint">读取版本只查看已保存内容，编辑草稿会保留。切到“项目引用”可将此版本显式更新到选定项目。</p>
      <div className="shared-resource-delete"><Button variant="danger-soft" isDisabled={resource.deleted||busy} onPress={()=>setDeleteOpen(true)}><Trash2 size={14}/>删除资源</Button>
       {deleteOpen&&<InlineAlert status="warning" role="alert" title="确认删除此公共资源？" actions={<><Button onPress={()=>setDeleteOpen(false)} isDisabled={busy}>取消删除</Button><Button variant="danger" onPress={remove} isDisabled={busy}>确认删除公共资源</Button></>}>删除后不再出现在选择列表。已有项目保留具体内容和固定版本，活动任务继续运行。</InlineAlert>}
      </div>
     </section>:<section className="shared-resource-usage" aria-label="公共资源项目引用">
      <div className="shared-resource-usage-heading"><h3>引用此资源的项目</h3><Chip size="sm" variant="soft">{usage?.total??0} 个项目</Chip><Button variant="ghost" tone="accent" isDisabled={busy} onPress={()=>setGeneration(value=>value+1)}><RefreshCw size={14}/>刷新引用</Button></div>
      <p className="hint">更新使用已保存 v{saved.revision}，未保存的资源编辑不参与更新。有未保存草稿的项目需先保存或放弃草稿。</p>
      <Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label="资源引用项目"><Table.Header><Table.Column isRowHeader>项目</Table.Column><Table.Column>固定引用</Table.Column><Table.Column>状态</Table.Column><Table.Column>选择更新</Table.Column></Table.Header><Table.Body>{usage?.entries.map(project=><Table.Row key={project.projectId}>
       <Table.Cell><Button variant="ghost" tone="accent" onPress={()=>{onClose();onOpenProject(project.projectId,project.projectName);}}>{project.projectName}</Button><small className="cell-secondary">项目 r{project.projectRevision}</small></Table.Cell>
       <Table.Cell>{project.bindings.map(binding=><div key={JSON.stringify(binding.target)}>{targetLabel(binding.target)} · v{binding.revision}</div>)}</Table.Cell><Table.Cell>{project.activeRun?'运行中':'已停止'}{dirtyProjects.includes(project.projectId)&&<small className="warning">有未保存草稿</small>}</Table.Cell>
       <Table.Cell><Checkbox label={`更新项目 ${project.projectName}`} checked={checked.includes(project.projectId)} disabled={dirtyProjects.includes(project.projectId)||resource.deleted||busy} onChange={value=>{setChecked(previous=>value?[...previous,project.projectId]:previous.filter(id=>id!==project.projectId));setPreview(undefined);}}/></Table.Cell>
      </Table.Row>)}</Table.Body></Table.Content></Table.ScrollContainer></Table>
      <PageNavigation label="引用项目分页" page={usagePage} pageCount={Math.ceil((usage?.total??0)/20)} onPageChange={setUsagePage} summary={`共 ${usage?.total??0} 个项目`} isDisabled={busy}/>
      {usage?.total===0?<p className="hint">暂无项目引用此资源，可在项目的终端配置或场景资源中选择引用。</p>:<Button tone="accent" isDisabled={busy||!chosen.length||dirtyChosen||resource.deleted} onPress={previewUpdates}>预览选中项目更新到 v{saved.revision}</Button>}
      {preview&&<section className="shared-resource-update-preview" aria-label="公共资源更新预览"><h3>更新差异 · {preview.resource.name} v{preview.resource.revision}</h3>{preview.projects.map(project=><section key={project.projectId}><h4>{project.name} · r{project.expectedRevision} → r{project.expectedRevision+1}</h4>{project.changes.map((change,index)=><Details key={index} defaultOpen summary={targetLabel(change.target)}><CodeDiff label={`${project.name} · ${targetLabel(change.target)}差异`} beforeLabel={`${project.name} 更新前 ${index+1}`} afterLabel={`${project.name} 更新后 ${index+1}`} before={typeof change.before==='string'?change.before:JSON.stringify(change.before,null,2)} after={typeof change.after==='string'?change.after:JSON.stringify(change.after,null,2)}/></Details>)}</section>)}<p className="hint">保存项目新修订，活动任务保持原快照。任意项目发生并发修改时，整组更新都会拒绝。</p><Button variant="primary" tone="success" isDisabled={busy||dirtyPreview||resource.deleted} onPress={applyUpdates}>确认保存 {preview.projects.length} 个项目的新修订</Button></section>}
     </section>}
    </ProjectToolTabs>
   </Drawer.Body>
   <Drawer.Footer className="shared-inspector-footer"><span className="hint">编辑草稿独立保留，查看或更新引用不会保存资源。</span><Button onPress={onClose} isDisabled={busy}>返回工作区</Button></Drawer.Footer>
  </Drawer.Dialog></Drawer.Content>
 </Drawer.Backdrop>;
}

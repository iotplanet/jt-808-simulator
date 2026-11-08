import {useEffect,useId,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {Drawer} from '@heroui/react/drawer';
import {Chip} from '@heroui/react/chip';
import {BookOpen,Library,Link2,RefreshCw,Unlink,X} from 'lucide-react';
import type {Edition,ProjectConfig,ResourceTarget,SharedResourceDetails,SharedResourceKind,SharedResourcePage,SharedResourceSummary} from './contracts';
import {hostError} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {Button,Details,Input,Label} from './ui';
import {PageNavigation} from './page-navigation';
import {bindingFor,detachResource,targetLabel} from './shared-resource-state';
import {CodeDiff} from './code-diff';
import {SharedResourceSelectionTable} from './shared-resource-selection-table';

interface Props {
 adapter:ProjectAdapter;config:ProjectConfig;target:ResourceTarget;kind:SharedResourceKind;
 onChange:(config:ProjectConfig,target?:ResourceTarget)=>void;
 onLibrary:(resourceId?:string,kind?:SharedResourceKind)=>void;onError:(error:unknown)=>void;
 versions?:readonly Edition[];inherited?:boolean;allowSelection?:boolean;triggerLabel?:string;
 /** Connection fields stay between their own heading/trigger and source actions. */
 heading?:ReactNode;children?:ReactNode;showOrigin?:boolean;
}
export function SharedResourcePicker({adapter,config,target,kind,onChange,onLibrary,onError,versions,inherited=false,allowSelection=true,triggerLabel='从公共资源选择',heading,children,showOrigin=true}:Props){
 const binding=bindingFor(config,target),common=bindingFor(config,{type:'commonServer'});
 const current=useRef({config,onChange,onError});current.current={config,onChange,onError};
 const mounted=useRef(true);useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const formId=useId();
 const [open,setOpen]=useState(false),[page,setPage]=useState(0),[list,setList]=useState<SharedResourcePage>(),[loading,setLoading]=useState(false);
 const [selected,setSelected]=useState(''),[selectedRevision,setSelectedRevision]=useState<number>(),[resource,setResource]=useState<SharedResourceDetails>(),[origin,setOrigin]=useState<SharedResourceDetails>();
 const [detailRequest,setDetailRequest]=useState(0);
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[path,setPath]=useState(target.type==='scenario'?target.path:'');
 const [publishing,setPublishing]=useState(false),[publishName,setPublishName]=useState(''),[publishDescription,setPublishDescription]=useState('');
 useEffect(()=>{setPath(target.type==='scenario'?target.path:'');setOpen(false);setSelected('');setSelectedRevision(undefined);setResource(undefined);setPublishing(false);},[target.type,target.type==='scenario'?target.path:target.type==='groupServer'?target.index:'']);
 useEffect(()=>{let stale=false;setOrigin(undefined);if(!binding)return;void adapter.call('sharedResourceGet',{resourceId:binding.resourceId}).then(value=>{if(!stale)setOrigin(value);}).catch(error=>{if(!stale)current.current.onError(error);});return()=>{stale=true;};},[adapter,binding?.resourceId,binding?.revision]);
 useEffect(()=>{let stale=false;if(!open)return;setLoading(true);void adapter.call('sharedResourceList',{kind,offset:page*20,limit:20}).then(value=>{if(!stale){setList(value);setPage(value.offset/20);}}).catch(error=>{if(!stale)setError(hostError(error).message);}).finally(()=>{if(!stale)setLoading(false);});return()=>{stale=true;};},[adapter,kind,page,open]);
 useEffect(()=>{let stale=false;setResource(undefined);if(!selected||!open)return;void adapter.call('sharedResourceGet',{resourceId:selected,revision:selectedRevision}).then(value=>{if(!stale)setResource(value);}).catch(error=>{if(!stale)setError(hostError(error).message);});return()=>{stale=true;};},[adapter,selected,selectedRevision,detailRequest,open]);
 const close=()=>{if(!busy){setOpen(false);setPublishing(false);setError('');}};
 const manageLibrary=()=>{close();onLibrary(undefined,kind);};
 const choose=(value:SharedResourceDetails)=>{setError('');setOpen(true);setSelected(value.id);setSelectedRevision(value.revision);setResource(value);};
 const selectResource=(item:SharedResourceSummary)=>{if(loading||busy)return;setSelected(item.id);setSelectedRevision(item.revision);setResource(undefined);setDetailRequest(value=>value+1);setError('');};
 const selectionReady=Boolean(resource&&resource.id===selected&&(selectedRevision===undefined||resource.revision===selectedRevision));
 const apply=async()=>{
  if(!resource||!selectionReady)return;setBusy(true);setError('');
  try{
   const destination=target.type==='scenario'?{...target,path}:target;
   const next=await adapter.call('sharedResourceApply',{resourceId:resource.id,revision:resource.revision,target:destination,inherited,config});
   if(!mounted.current)return;
   if(current.current.config!==config)throw new Error('项目草稿已变化，请重新选择资源，避免覆盖其他修改。');
   current.current.onChange(next,destination);setOpen(false);
  }catch(error){if(mounted.current)setError(hostError(error).message);}
  finally{if(mounted.current)setBusy(false);}
 };
 const incompatible=resource?.data.kind==='scenario'&&versions?.some(version=>!resource.compatibleVersions.includes(version));
 const collision=target.type==='scenario'&&path!==target.path&&Object.hasOwn(config.resources,path);
 const before=target.type==='scenario'?config.resources[path]??'':JSON.stringify(target.type==='commonServer'?config.profile.server:{...config.profile.server,...config.profile.groups[target.index]?.server},null,2);
 const publish=async()=>{
  setBusy(true);setError('');
  try{
   const data=kind==='scenario'&&target.type==='scenario'?{kind:'scenario' as const,content:config.resources[target.path]}:{kind:'server' as const,host:target.type==='groupServer'?(config.profile.groups[target.index]?.server?.host??config.profile.server.host):config.profile.server.host,tcpPort:null as number|null,udpPort:null as number|null};
   if(data.kind==='server'){const server=target.type==='groupServer'?{...config.profile.server,...config.profile.groups[target.index]?.server}:config.profile.server;data[server.transport==='tcp'?'tcpPort':'udpPort']=server.port;}
   const created=await adapter.call('sharedResourceCreate',{name:publishName,description:publishDescription,data});
   if(mounted.current){setPublishing(false);onLibrary(created.id,created.kind);}
  }catch(error){if(mounted.current)setError(hostError(error).message);}
  finally{if(mounted.current)setBusy(false);}
 };
 const trigger=allowSelection&&<Button size="sm" variant="secondary" isDisabled={busy} onPress={()=>{setPublishing(false);setOpen(true);setError('');}} aria-haspopup="dialog"><Library size={14}/>{triggerLabel}</Button>;
 return <div className={`shared-resource-picker${heading?' shared-resource-picker-with-fields':''}`}>
  {(heading||trigger)&&<div className="shared-resource-picker-heading">{heading}{trigger}</div>}
  {children}
  <div className="shared-resource-actions">
   {binding&&showOrigin&&<span className="shared-resource-origin"><Chip size="sm" variant="soft" color="accent"><Link2 size={12}/>{binding.name} · v{binding.revision}</Chip>{binding.inherited&&<span className="hint">继承公共服务器</span>}</span>}
   {binding&&origin?.deleted&&<span className="hint">来源已删除，保留当前配置</span>}
   {!binding&&heading&&<span className="hint">手动配置</span>}
   {binding&&<Button size="sm" variant="ghost" onPress={()=>onLibrary(binding.resourceId,kind)}>查看来源</Button>}
   {binding&&origin&&!origin.deleted&&origin.latestRevision>binding.revision&&<Button size="sm" tone="accent" onPress={()=>choose(origin)}><RefreshCw size={12}/>更新到 v{origin.latestRevision}</Button>}
   {binding&&<Button size="sm" variant="ghost" tone="warning" onPress={()=>current.current.onChange(detachResource(current.current.config,target))}><Unlink size={12}/>解除引用</Button>}
   {!binding&&(kind==='server'||target.type==='scenario'&&Boolean(config.resources[target.path]))&&<Button size="sm" variant="ghost" isDisabled={busy} onPress={()=>{setOpen(false);setPublishing(true);setError('');setPublishName(kind==='scenario'&&target.type==='scenario'?target.path:'测试服务器');}}>另存到公共资源</Button>}
   {target.type==='groupServer'&&common&&<Button size="sm" variant="ghost" isDisabled={busy} onPress={()=>{setBusy(true);void adapter.call('sharedResourceApply',{resourceId:common.resourceId,revision:common.revision,target,inherited:true,config}).then(next=>{if(mounted.current&&current.current.config===config)current.current.onChange(next,target);}).catch(error=>current.current.onError(error)).finally(()=>{if(mounted.current)setBusy(false);});}}>继承公共服务器</Button>}
  </div>
  <Drawer.Backdrop isOpen={open||publishing} onOpenChange={value=>{if(!value)close();}} isDismissable={!busy} isKeyboardDismissDisabled={busy}>
   <Drawer.Content placement="right"><Drawer.Dialog className="shared-resource-drawer" aria-label={publishing?'另存公共资源':kind==='server'?'引用公共服务器':'引用公共场景'}>
    <Drawer.Header className="shared-resource-drawer-heading"><div><Drawer.Heading>{publishing?'另存到公共资源':kind==='server'?'引用公共服务器':'引用公共场景'}</Drawer.Heading><p className="hint">{targetLabel(target)} · {publishing?'保存为可复用的独立资源':'选定资源后确认写入项目草稿'}</p></div><Button variant="ghost" isIconOnly isDisabled={busy} aria-label="关闭资源抽屉" onPress={close}><X size={16}/></Button></Drawer.Header>
    <Drawer.Body>
     {publishing?<form id={formId} className="shared-resource-publish" aria-label="另存公共资源" onSubmit={event=>{event.preventDefault();void publish();}}><div className="project-form-grid"><Label>资源名称<Input aria-label="另存资源名称" value={publishName} onChange={event=>setPublishName(event.target.value)}/></Label><Label>说明<Input aria-label="另存资源说明" value={publishDescription} onChange={event=>setPublishDescription(event.target.value)}/></Label></div><p className="hint">创建独立的公共资源，当前项目配置保持原样。服务器仅保存当前目标的传输端口，可在资源库补充另一端口。</p></form>:<>
      <div className="shared-resource-drawer-tools"><span className="hint">{loading?'正在读取资源…':'当前账号的公共资源库'}</span><Button variant="ghost" isDisabled={busy} onPress={manageLibrary}><BookOpen size={13}/>管理公共资源</Button></div>
      <div className="shared-resource-choice-heading"><h3>{kind==='server'?'选择公共服务器':'选择公共场景'}</h3><span className="hint">点击一行选中，再确认写入草稿。</span></div>
      <SharedResourceSelectionTable kind={kind} entries={list?.entries??[]} {...{selected,selectedRevision,loading}} disabled={busy} onSelect={selectResource}/>
      <PageNavigation label="公共资源选择分页" page={page} pageCount={Math.ceil((list?.total??0)/20)} onPageChange={setPage} summary={`共 ${list?.total??0} 项`} compact isDisabled={loading||busy}/>
      {!loading&&list?.total===0&&<p className="hint">尚无可引用的资源，可前往公共资源新建。</p>}
      {selected&&!resource&&!error&&<p role="status" className="hint">正在读取所选资源…</p>}
      {resource&&<section className="shared-resource-selection" aria-label="所选公共资源预览"><div className="shared-resource-selected-title"><strong>{resource.name}</strong><Chip size="sm" variant="soft" color="accent">v{resource.revision}</Chip></div>{resource.description&&<p className="hint">{resource.description}</p>}
       {resource.data.kind==='server'?<dl className="shared-resource-facts"><div><dt>服务器地址</dt><dd><code>{resource.data.host}</code></dd></div><div><dt><Chip size="sm" variant="soft" color="accent">TCP</Chip></dt><dd>{resource.data.tcpPort??'未配置'}</dd></div><div><dt><Chip size="sm" variant="soft" color="warning">UDP</Chip></dt><dd>{resource.data.udpPort??'未配置'}</dd></div></dl>:<><Label>项目内场景资源路径<Input aria-label="引用场景资源路径" value={path} onChange={event=>setPath(event.target.value)}/></Label><p className={incompatible?'warning':'hint'}>适用版本：{resource.compatibleVersions.join(' / ')}{incompatible?'；当前终端包含不兼容版本，请选择其他场景。':''}</p></>}
       <p className="hint">固定使用 v{resource.revision}，公共资源的后续修改不会自动更新此项目。</p>
       <Details key={`${resource.id}:${resource.revision}`} summary="查看配置差异"><CodeDiff beforeLabel="选用前的项目内容" afterLabel="选用的公共资源内容" before={before} after={resource.data.kind==='scenario'?resource.data.content:JSON.stringify(resource.data,null,2)}/></Details>
       {collision&&<p className="warning">此路径已有其他项目资源，请选择新的路径以保留原内容。</p>}
      </section>}
     </>}
     {error&&<p role="alert" className="failure">{error}</p>}
    </Drawer.Body>
    <Drawer.Footer className="shared-resource-drawer-footer"><p className="hint">{publishing?'保存到公共资源库，当前项目配置保持原样。':'写入草稿后，还需点击项目顶部“保存”。活动任务保留原配置。'}</p><div><Button variant="ghost" isDisabled={busy} onPress={close}>取消</Button>{publishing?<Button type="submit" form={formId} className="primary" isDisabled={busy||!publishName.trim()}>保存到公共资源库</Button>:<Button className="primary" isDisabled={busy||!selectionReady||!resource||Boolean(incompatible)||collision||resource.deleted} onPress={()=>void apply()}>将 v{selectionReady?resource?.revision:'…'} 引用写入项目草稿</Button>}</div></Drawer.Footer>
   </Drawer.Dialog></Drawer.Content>
  </Drawer.Backdrop>
 </div>;
}

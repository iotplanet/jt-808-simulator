import type {Capabilities,Edition} from './contracts';
import {CodecSupportButton} from './codec-inspection';
import {useEffect,useRef,useState} from 'react';
import {ArrowLeft,Binary,Braces,FilePlus2,Folder,FolderPlus,MoreHorizontal,RefreshCw,Search,Star} from 'lucide-react';
import {Dropdown} from '@heroui/react/dropdown';
import {Button,Input,Select,SelectOption} from './ui';
import {useWorkbenchTranslation} from './localization-react';
import {codecTemplates,createCodecTemplate} from './codec-templates';
import type {LabList,LabNode,LabPage} from './project-contracts';
import type {Lab} from './use-protocol-lab';
import {PageNavigation} from './page-navigation';
import {useViewState} from './view-state';

const idLabel=(id:number)=>'0x'+id.toString(16).padStart(4,'0').toUpperCase();
type Group=Exclude<LabList['scope'],'search'>|'examples';
export function LabLibrary({lab,capabilities}:{lab:Lab;capabilities?:Capabilities}){
 const {t}=useWorkbenchTranslation();
 const [group,setGroup]=useViewState<Group>('group','children');
 const [path,setPath]=useViewState<LabNode[]>('folder',[]);
 const [query,setQuery]=useViewState('query','');
 const [version,setVersion]=useViewState('version','');
 const [page,setPage]=useViewState('page',0);
 const [data,setData]=useState<LabPage>({entries:[],total:0});
 const [loading,setLoading]=useState(false);
 const [moving,setMoving]=useState<LabNode>();
 const drag=useRef<LabNode|undefined>(undefined);
 const examples=group==='examples';
 const scope=group==='children'&&(query||version)?'search':group;
 const folder=scope==='children'?path.at(-1):undefined;
 const parent=folder?.id;
 useEffect(()=>{lab.folder.current=parent??null;},[parent]);
 const selected=version as Edition||'2019';
 useEffect(()=>{
  if(scope==='examples'){setLoading(false);return;}
  let current=true;
  setLoading(true);
  const timer=setTimeout(()=>void lab.library({action:'list',scope,parent,query:query.trim(),version:version as Edition||undefined,offset:page*50,limit:50}).then(value=>{
   if(!current)return;
   const result=value as LabPage;
   setData(result);
   if(page*50>=result.total&&page)setPage(Math.max(0,Math.ceil(result.total/50)-1));
  }).catch(e=>{if(current){setData({entries:[],total:0});lab.warn(lab.failure(e));}}).finally(()=>{if(current)setLoading(false);}),query?180:0);
  return()=>{current=false;clearTimeout(timer);};
 },[lab.epoch,scope,parent,query,version,page]);
 function switchGroup(g:Group){setGroup(g);setPath([]);setQuery('');setVersion('');setPage(0);setMoving(undefined);}
 function changeFolder(next:LabNode[]){setPath(next);setPage(0);}
 function move(n:LabNode,dest?:string,before?:string){
  void lab.mutate({action:'move',id:n.id,revision:n.revision,parent:dest,before}).then(()=>setMoving(undefined)).catch(e=>lab.warn(lab.failure(e)));
 }
 function sort(n:LabNode,index:number,direction:number){
  const target=page*50+index+direction;
  if(target<0||target>=data.total)return;
  const before=direction<0?index-1:index+2;
  if(page*50+before>=data.total||data.entries[before]){
   move(n,parent,data.entries[before]?.id);
  }else{
   // Resolve the anchor across a page boundary without reading document bodies.
   void lab.library({action:'list',scope:'children',parent,offset:page*50+before,limit:1})
    .then(value=>move(n,parent,(value as LabPage).entries[0]?.id)).catch(e=>lab.warn(lab.failure(e)));
  }
 }
 function action(n:LabNode,key:string,i:number){
  const {id,revision}=n;
  if(key==='favorite')void lab.mutate({action:'favorite',id,favorite:!n.favorite}).catch(e=>lab.warn(lab.failure(e)));
  if(key==='move'){switchGroup('children');setMoving(n);}
  if(key==='up'||key==='down')sort(n,i,key==='up'?-1:1);
  if(key==='delete')lab.ask({title:t('lab:delete',{name:n.name}),danger:true,confirm:t('common:delete'),submit:()=>lab.mutate({action:'delete',id,revision})});
  if(key==='copy'||key==='rename')lab.ask({title:t('lab:'+key),initial:key==='rename'?n.name:t('lab:copyName',{name:n.name}),submit:name=>lab.mutate(key==='copy'?{action:'copy',id,name,parent:n.parent}:{action:'rename',name,id,revision})});
 }
 const matches=codecTemplates.filter(item=>item.versions.includes(selected)&&(idLabel(item.messageId)+item.title).toLowerCase().includes(query.trim().toLowerCase()));
 return <aside className="task-explorer lab-library" aria-label={t('lab:children')}>
  <div className="explorer-heading">{t('lab:title')}<Button variant="ghost" isIconOnly aria-label={t('common:refresh')} onPress={lab.changed}><RefreshCw size={13}/></Button></div>
  <div className="lab-new">
   <Button tone="accent" aria-label={t('lab:newHex')} onPress={()=>lab.create({text:'',format:'hex',version:selected})}><FilePlus2 size={14}/>HEX</Button>
   <Button aria-label={t('lab:newJson')} onPress={()=>lab.create({text:'',format:'json',version:selected})}><Braces size={14}/>JSON</Button>
   <Button variant="ghost" isIconOnly aria-label={t('lab:folder')} title={t('lab:folder')} onPress={()=>lab.ask({title:t('lab:folder'),initial:'',submit:async name=>{await lab.mutate({action:'create',name,parent});if(scope!=='children')switchGroup('children');}})}><FolderPlus size={15}/></Button>
  </div>
  <div className="lab-search"><Search size={14}/><Input variant="secondary" type="search" aria-label={t('lab:search')} placeholder={t('lab:search')} value={query} onChange={e=>{setQuery(e.target.value);setPage(0);}}/></div>
  <div className="lab-filters">
   <Select aria-label={t('lab:group')} value={group} onValueChange={v=>switchGroup(v as Group)}>
    {['children','favorites','examples','recent'].map(k=><SelectOption value={k} key={k}>{t('lab:'+k)}</SelectOption>)}
   </Select>
   <Select aria-label={t('lab:filter')} value={examples?selected:version} onValueChange={v=>{setVersion(v);setPage(0);}}>
    {!examples&&<SelectOption value="">{t('lab:all')}</SelectOption>}
    {['2011','2013','2019'].map(v=><SelectOption key={v}>{v}</SelectOption>)}
   </Select>
  </div>
  {folder&&<Button variant="ghost" onPress={()=>changeFolder(path.slice(0,-1))}><ArrowLeft size={14}/>{folder.name}</Button>}
  {moving&&<div className="lab-new"><Button tone="accent" onPress={()=>move(moving,parent)}>{t('lab:moveHere')}</Button><Button onPress={()=>setMoving(undefined)}>{t('common:cancel')}</Button></div>}
  <div className="lab-entries" aria-busy={loading} inert={loading}>
   {examples?(['uplink','downlink'] as const).map(direction=>{
    const items=matches.filter(item=>item.direction===direction);
    return items.length>0&&<section key={direction} className="lab-examples">
     <h3>{t(direction==='uplink'?'codec:uplink':'codec:downlink')}</h3>
     {items.map(item=><Button className="lab-node" variant="ghost" key={item.messageId} onPress={()=>lab.create({format:'json',version:selected,text:JSON.stringify(createCodecTemplate(selected,item.messageId),null,2)},item.title+'.json')}>
      <Braces size={15}/><span>{item.title}<small>{idLabel(item.messageId)} · {selected}</small></span>
     </Button>)}
    </section>;
   }):data.entries.map((n,i)=>{
    const Icon=!n.format?Folder:n.format==='hex'?Binary:Braces;
    const order=scope==='children';
    const menu=['rename',...(n.format?['copy','favorite']:[]),'move',...(order?['up','down']:[]),'delete'];
    return <div key={n.id} className="lab-row" data-active={lab.doc?.entry?.id===n.id} draggable={order}
      onDragStart={event=>{event.dataTransfer.setData('application/x-lab-node',n.id);drag.current=n;}}
      onDragEnd={()=>{drag.current=undefined;}}
      onDragOver={event=>{if(order&&drag.current&&n.id!==drag.current.id){event.preventDefault();event.currentTarget.dataset.target='true';}}}
      onDragLeave={event=>{delete event.currentTarget.dataset.target;}}
      onDrop={event=>{event.preventDefault();delete event.currentTarget.dataset.target;if(drag.current&&n.id!==drag.current.id)move(drag.current,parent,n.id);drag.current=undefined;}}
      onKeyDown={event=>{if(order&&event.altKey&&['ArrowUp','ArrowDown'].includes(event.key)){event.preventDefault();event.stopPropagation();sort(n,i,event.key==='ArrowUp'?-1:1);}}}>
     <Button className="lab-node" variant="ghost" title={n.name} onPress={()=>n.format?void lab.open(n):changeFolder([...path,n])}>
      <Icon size={15}/><span>{n.name}{n.format&&<small>{[n.format.toUpperCase(),n.version,n.messageId===null?'':idLabel(n.messageId)].filter(Boolean).join(' · ')}</small>}</span>{n.favorite&&<Star size={12} fill="currentColor"/>}
     </Button>
     <Dropdown><Button isIconOnly variant="ghost" aria-label={t('lab:actions',{name:n.name})}><MoreHorizontal size={14}/></Button>
      <Dropdown.Popover><Dropdown.Menu aria-label={t('lab:actions',{name:n.name})} onAction={key=>action(n,String(key),i)}>
       {menu.map(key=><Dropdown.Item key={key} id={key} isDisabled={key==='up'&&!page&&!i||key==='down'&&page*50+i===data.total-1} variant={key==='delete'?'danger':'default'}>{t(key==='delete'?'common:delete':'lab:'+(key==='favorite'&&n.favorite?'unfavorite':key))}</Dropdown.Item>)}
      </Dropdown.Menu></Dropdown.Popover>
     </Dropdown>
    </div>;
   })}
   {(examples?!matches.length:!loading&&!data.total)&&<p className="lab-empty">{t(query||version||group!=='children'?'common:noRecords':'lab:empty')}</p>}
  </div>
  {!examples&&data.total>50&&<PageNavigation compact label={t('lab:children')} page={page} pageCount={Math.ceil(data.total/50)} onPageChange={setPage}/>}
  <CodecSupportButton capabilities={capabilities}/>
 </aside>;
}

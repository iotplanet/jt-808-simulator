import {memo,useCallback,useId,useRef} from 'react';
import {ChevronUp,Pencil,Plus,Trash2} from 'lucide-react';
import {Table} from '@heroui/react/table';
import {Chip} from '@heroui/react/chip';
import {Button,Input,Label,Select,SelectOption} from './ui';
import type {GroupConfig,Profile} from './contracts';

/** Summaries stay readable; the selected group's form expands directly below its row. */
export const ProjectTerminalGroups=memo(function ProjectTerminalGroups({profile,selectedIndex,onSelect,onChange}:{profile:Profile;selectedIndex:number|null;onSelect:(index:number|null)=>void;onChange:(groups:GroupConfig[])=>void}){
 const selected=selectedIndex===null?undefined:profile.groups[selectedIndex];
 const editor=useRef<HTMLElement>(null);const table=useRef<HTMLDivElement>(null);const editorId=useId();const focusRequested=useRef(false);const revealRequested=useRef(false);
 // The collection mounts detail content separately from its parent. Reveal/focus
 // when the actual editor attaches, so the request survives collection updates.
 const attachEditor=useCallback((node:HTMLElement|null)=>{editor.current=node;if(!node)return;const input=node.querySelector('input');if(focusRequested.current||revealRequested.current)input?.scrollIntoView({block:'nearest',inline:'nearest'});if(focusRequested.current)input?.focus({preventScroll:true});focusRequested.current=false;revealRequested.current=false;},[]);
 const focusEditor=()=>{const input=editor.current?.querySelector('input');input?.scrollIntoView({block:'nearest',inline:'nearest'});input?.focus({preventScroll:true});};
 const showEditor=(index:number)=>{if(index===selectedIndex)focusEditor();else{focusRequested.current=true;onSelect(index);}};
 const closeEditor=()=>{focusRequested.current=false;revealRequested.current=false;table.current?.querySelector<HTMLButtonElement>(`button[data-group-editor="${selectedIndex}"]`)?.focus({preventScroll:true});onSelect(null);};
 const edit=(patch:Partial<GroupConfig>)=>onChange(profile.groups.map((group,index)=>index===selectedIndex?{...group,...patch}:group));
 const remove=(index:number)=>{
  onChange(profile.groups.filter((_,i)=>i!==index));
  if(selectedIndex===index)onSelect(null);
  else if(selectedIndex!==null&&selectedIndex>index)onSelect(selectedIndex-1);
 };
 const label=`分组 ${(selectedIndex??0)+1}`;
 const groupEditor=selected&&<section key={selectedIndex} id={editorId} ref={attachEditor} className="project-group-editor" aria-label={`编辑${label}`}>
   <div className="project-section-toolbar"><h3>编辑{label} · {selected.name||'未命名分组'}</h3><Button variant="ghost" onPress={closeEditor}>完成编辑</Button></div>
   <p className="hint">修改会写入项目草稿，点击顶部“保存”提交修订。连接和场景留空时继承公共配置。</p>
   <div className="project-form-grid group-editor-grid">
    <Label>分组名称<Input aria-label={`${label} 名称`} value={selected.name??''} onChange={event=>edit({name:event.target.value})}/></Label>
    <Label>协议版本<Select aria-label={`${label} 协议版本`} value={selected.version} onValueChange={version=>edit({version:version as GroupConfig['version']})}>{['2011','2013','2019'].map(version=><SelectOption key={version}>{version}</SelectOption>)}</Select></Label>
    <Label>终端数量<Input aria-label={`${label} 数量`} type="number" min={1} value={selected.count} onChange={event=>edit({count:Number(event.target.value)})}/></Label>
    <Label>起始号码<Input className="mono" aria-label={`${label} 起始号码`} value={selected.range.start} onChange={event=>edit({range:{...selected.range,start:event.target.value}})}/></Label>
    <Label>结束号码<Input className="mono" aria-label={`${label} 结束号码`} value={selected.range.end} onChange={event=>edit({range:{...selected.range,end:event.target.value}})}/></Label>
    <Label>传输覆盖<Select aria-label={`${label} 传输`} value={selected.server?.transport??''} onValueChange={transport=>{const server={...selected.server};if(transport)server.transport=transport as 'tcp'|'udp';else delete server.transport;edit({server});}}><SelectOption value="">继承 {profile.server.transport.toUpperCase()}</SelectOption><SelectOption value="tcp">TCP</SelectOption><SelectOption value="udp">UDP</SelectOption></Select></Label>
    <Label>主机覆盖<Input aria-label={`${label} 主机`} placeholder={profile.server.host} value={selected.server?.host??''} onChange={event=>{const server={...selected.server};if(event.target.value)server.host=event.target.value;else delete server.host;edit({server});}}/></Label>
    <Label>端口覆盖<Input aria-label={`${label} 端口`} type="number" placeholder={String(profile.server.port)} value={selected.server?.port??''} onChange={event=>{const server={...selected.server};if(event.target.value)server.port=Number(event.target.value);else delete server.port;edit({server});}}/></Label>
    <Label className="group-scenario-field">场景覆盖<Input aria-label={`${label} 场景`} placeholder={profile.scenario||'继承公共场景'} value={selected.scenario??''} onChange={event=>edit({scenario:event.target.value||undefined})}/></Label>
   </div>
  </section>;
 return <section aria-label="终端分组管理">
  <div className="project-section-toolbar"><h3>终端分组 · TCP / UDP 可混合</h3><span className="hint">{profile.groups.length} 组 · {profile.groups.reduce((sum,group)=>sum+group.count,0)} 个终端</span><Button onPress={()=>{onChange([...profile.groups,{name:'新分组',version:'2019',range:{start:'00000000000000000001',end:'00000000000000000001'},count:1}]);showEditor(profile.groups.length);}}><Plus size={16}/>添加分组</Button></div>
  <div ref={table} className="project-group-table"><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label="终端分组" selectionMode="single" selectionBehavior="replace" selectedKeys={selected?new Set([`group-${selectedIndex}`]):new Set()} onSelectionChange={keys=>{if(keys!=='all'){const key=[...keys][0];if(key===undefined)onSelect(null);else if(String(key).startsWith('group-')){const index=Number(String(key).slice(6));if(index!==selectedIndex){revealRequested.current=true;onSelect(index);}}}}}>
   <Table.Header><Table.Column id="identity" isRowHeader>分组 / 协议</Table.Column><Table.Column id="range">终端号段</Table.Column><Table.Column id="count">数量</Table.Column><Table.Column id="server">连接目标</Table.Column><Table.Column id="scenario">场景</Table.Column><Table.Column id="actions" aria-label="分组操作"/></Table.Header>
   <Table.Body>{profile.groups.flatMap((group,index)=>{
    const server={...profile.server,...group.server};const scenario=group.scenario??profile.scenario;const expanded=index===selectedIndex;
    const row=<Table.Row key={`group-${index}`} id={`group-${index}`} textValue={group.name||`分组 ${index+1}`} className="project-group-row" onAction={()=>showEditor(index)}>
     <Table.Cell><div className="table-cell-stack"><strong>{group.name||`分组 ${index+1}`}</strong><small>JT/T 808 · {group.version}</small></div></Table.Cell>
     <Table.Cell><div className="group-range"><small>起</small><code>{group.range.start}</code><small>止</small><code>{group.range.end}</code></div></Table.Cell>
     <Table.Cell><span className="table-count">{group.count}</span></Table.Cell>
     <Table.Cell><div className="table-cell-stack"><div className="group-target"><Chip size="sm" variant="soft" color={server.transport==='udp'?'warning':'accent'}>{server.transport.toUpperCase()}</Chip><code>{server.host}:{server.port}</code></div><small>{group.server&&Object.keys(group.server).length?'分组覆盖':'继承公共连接'}</small></div></Table.Cell>
     <Table.Cell><div className="table-cell-stack group-scenario" title={scenario}><span>{scenario||'未设置场景'}</span><small>{group.scenario?'分组覆盖':'继承公共场景'}</small></div></Table.Cell>
     <Table.Cell><div className="table-row-actions"><Button variant="ghost" isIconOnly data-group-editor={index} aria-label={`${expanded?'收起':'编辑'}分组 ${index+1}`} aria-expanded={expanded} aria-controls={expanded?editorId:undefined} title={`${expanded?'收起':'编辑'} ${group.name||`分组 ${index+1}`}`} onPress={()=>expanded?closeEditor():showEditor(index)}>{expanded?<ChevronUp size={16}/>:<Pencil size={16}/>}</Button><Button variant="ghost" isIconOnly aria-label={`删除分组 ${index+1}`} title="从项目草稿移除此分组" onPress={()=>remove(index)}><Trash2 size={16}/></Button></div></Table.Cell>
    </Table.Row>;
    // Only disable selection on the detail row: all form controls remain interactive.
    return expanded?[row,<Table.Row key={`editor-${index}`} id={`editor-${index}`} className="project-group-detail-row" textValue={`编辑分组 ${index+1}`} isDisabled disabledBehavior="selection"><Table.Cell colSpan={6}>{groupEditor}</Table.Cell></Table.Row>]:[row];
   })}</Table.Body>
  </Table.Content></Table.ScrollContainer></Table></div>
 </section>;
});

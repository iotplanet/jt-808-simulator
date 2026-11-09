import {memo,useCallback,useId,useMemo,useRef} from 'react';
import {ChevronUp,Pencil,Plus,Trash2} from 'lucide-react';
import {Table} from '@heroui/react/table';
import {Card} from '@heroui/react/card';
import {RadioGroup} from '@heroui/react/radio-group';
import {Radio} from '@heroui/react/radio';
import {groupServer,inheritGroupServer,inheritsServer} from './project-connections';
import {bindingFor} from './shared-resource-state';
import {Chip} from '@heroui/react/chip';
import {Button,Input,Label} from './ui';
import type {GroupConfig,Profile,ProjectConfig,SharedResourceKind} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {ProjectConnectionSettings} from './project-connection-settings';
import {ExpandableTableRow} from './expandable-table-row';
import {scenarioChoices,scenarioTitle,resolveScenario,scenarioIssue} from './scenario-catalog';

/** Summaries stay readable; the selected group's form expands directly below its row. */
export const ProjectTerminalGroups=memo(function ProjectTerminalGroups({profile,resources,selectedIndex,onSelect,onChange,onManageScenarios,adapter,config,onConfigChange,onLibrary,onError}:{adapter:ProjectAdapter;config:ProjectConfig;onConfigChange:(config:ProjectConfig)=>void;onLibrary:(resourceId?:string,kind?:SharedResourceKind)=>void;onError:(error:unknown)=>void;profile:Profile;resources:Record<string,string>;onManageScenarios:(reference?:string)=>void;selectedIndex:number|null;onSelect:(index:number|null)=>void;onChange:(groups:GroupConfig[])=>void}){
 const choices=useMemo(()=>scenarioChoices(resources),[resources]);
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
   <div className="project-section-toolbar"><h3>编辑{label} · {selected.name||'未命名分组'}</h3><Button variant="ghost" onPress={closeEditor}>收起编辑</Button></div>
   <p className="hint">修改会写入项目草稿，点击顶部“保存”提交修订。选择继承项目默认配置，或为本组设置独立目标。</p>
   <Card variant="default" className="project-group-basics"><Card.Header><Card.Title>基础信息与号段</Card.Title></Card.Header><Card.Content className="project-form-grid group-editor-grid">
    <Label className="group-name-field"><span className="project-field-label">分组名称</span><Input variant="secondary" aria-label={`${label} 名称`} value={selected.name??''} onChange={event=>edit({name:event.target.value})}/></Label>
    <RadioGroup variant="secondary" className="project-choice-field" aria-label={`${label} 协议版本`} orientation="horizontal" value={selected.version} onChange={version=>edit({version:version as GroupConfig['version']})}><Label>协议版本</Label>{['2011','2013','2019'].map(version=><Radio key={version} value={version}><Radio.Content><Radio.Control><Radio.Indicator/></Radio.Control><Label>{version}</Label></Radio.Content></Radio>)}</RadioGroup>
    <Label><span className="project-field-label">终端数量</span><Input variant="secondary" aria-label={`${label} 数量`} type="number" min={1} value={selected.count} onChange={event=>edit({count:Number(event.target.value)})}/></Label>
    <Label className="group-range-field"><span className="project-field-label">起始号码</span><Input variant="secondary" className="mono" aria-label={`${label} 起始号码`} value={selected.range.start} onChange={event=>edit({range:{...selected.range,start:event.target.value}})}/></Label>
    <Label className="group-range-field group-range-end"><span className="project-field-label">结束号码</span><Input variant="secondary" className="mono" aria-label={`${label} 结束号码`} value={selected.range.end} onChange={event=>edit({range:{...selected.range,end:event.target.value}})}/></Label>
   </Card.Content></Card>
   <ProjectConnectionSettings {...{adapter,config,onLibrary,onError,onManageScenarios,onConfigChange}} groupIndex={selectedIndex!}/>
  </section>;
 return <section aria-label="终端分组管理">
  <div className="project-section-toolbar project-group-toolbar"><div className="project-group-heading"><h3>终端分组 · TCP / UDP 可混合</h3><span className="hint">{profile.groups.length} 组 · {profile.groups.reduce((sum,group)=>sum+group.count,0)} 个终端</span></div><Button tone="accent" onPress={()=>{const next={...config,profile:{...profile,groups:[...profile.groups,{name:'新分组',version:'2019' as const,range:{start:'00000000000000000001',end:'00000000000000000001'},count:1,server:{transport:profile.server.transport}}]}};onConfigChange(inheritGroupServer(next,profile.groups.length));showEditor(profile.groups.length);}}><Plus size={16}/>添加分组</Button></div>
  <div ref={table} className="project-group-table"><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label="终端分组" selectionMode="none">
   <Table.Header><Table.Column id="identity" isRowHeader>分组 / 协议</Table.Column><Table.Column id="range">终端号段</Table.Column><Table.Column id="count">数量</Table.Column><Table.Column id="server">连接目标</Table.Column><Table.Column id="scenario">场景</Table.Column><Table.Column id="actions" aria-label="分组操作"/></Table.Header>
   <Table.Body>{profile.groups.flatMap((group,index)=>{
    const server=groupServer(config,index);const binding=bindingFor(config,{type:'groupServer',index});const scenario=group.scenario??profile.scenario;const expanded=index===selectedIndex;
    const toggle=()=>expanded?closeEditor():showEditor(index);
    const row=<ExpandableTableRow key={`group-${index}`} id={`group-${index}`} textValue={group.name||`分组 ${index+1}`} className="project-group-row" expanded={expanded} onToggle={toggle}>
     <Table.Cell><div className="table-cell-stack"><strong>{group.name||`分组 ${index+1}`}</strong><small>JT/T 808 · {group.version}</small></div></Table.Cell>
     <Table.Cell><div className="group-range"><small>起</small><code>{group.range.start}</code><small>止</small><code>{group.range.end}</code></div></Table.Cell>
     <Table.Cell><span className="table-count">{group.count}</span></Table.Cell>
     <Table.Cell><div className="table-cell-stack"><div className="group-target"><Chip size="sm" variant="soft" color={server.transport==='udp'?'warning':'accent'}>{server.transport.toUpperCase()}</Chip><code>{server.host}:{server.port??'缺少端口'}</code></div><small>{binding&&!binding.inherited?`${binding.name} · v${binding.revision}`:inheritsServer(config,index)?'继承项目默认':'独立配置'}</small></div></Table.Cell>
     <Table.Cell><div className="table-cell-stack group-scenario" title={scenario}><span>{scenarioTitle(scenario,choices)}</span><small className={scenarioIssue(resolveScenario(scenario,choices),[group.version])?'warning':''}>{scenarioIssue(resolveScenario(scenario,choices),[group.version])?'场景不可用 · 请编辑检查':group.scenario!==undefined?'分组覆盖':'继承公共场景'}</small></div></Table.Cell>
     <Table.Cell><div className="table-row-actions"><Button variant="ghost" tone={expanded?undefined:"accent"} isIconOnly data-group-editor={index} aria-label={`${expanded?'收起':'编辑'}分组 ${index+1}`} aria-expanded={expanded} aria-controls={expanded?editorId:undefined} title={`${expanded?'收起':'编辑'} ${group.name||`分组 ${index+1}`}`} onPress={toggle}>{expanded?<ChevronUp size={16}/>:<Pencil size={16}/>}</Button><Button variant="ghost" tone="danger" isIconOnly aria-label={`删除分组 ${index+1}`} title="从项目草稿移除此分组" onPress={()=>remove(index)}><Trash2 size={16}/></Button></div></Table.Cell>
    </ExpandableTableRow>;
    // Only disable selection on the detail row: all form controls remain interactive.
    return expanded?[row,<Table.Row key={`editor-${index}`} id={`editor-${index}`} className="project-group-detail-row" textValue={`编辑分组 ${index+1}`} isDisabled disabledBehavior="selection"><Table.Cell colSpan={6}>{groupEditor}</Table.Cell></Table.Row>]:[row];
   })}</Table.Body>
  </Table.Content></Table.ScrollContainer></Table></div>
 </section>;
});

import {useWorkbenchTranslation} from './localization-react';
import {formatNumber,translate as t} from './localization.ts';
import {createContext,memo,useCallback,useContext,useId,useMemo,useRef,type ReactNode} from 'react';
import {ChevronUp,Pencil,Plus,Trash2} from 'lucide-react';
import {Table} from '@heroui/react/table';
import {groupServer,inheritGroupServer,inheritsServer} from './project-connections';
import {bindingFor} from './shared-resource-state';
import {Chip} from '@heroui/react/chip';
import {Button} from './ui';
import type {GroupConfig,Profile,ProjectConfig,SharedResourceKind} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {ProjectConnectionSettings} from './project-connection-settings';
import {ProjectGroupBasics} from './project-group-basics';
import {inspectGroupRange} from './project-terminal-range';
import {ExpandableTableRow} from './expandable-table-row';
import {scenarioChoices,scenarioTitle,resolveScenario,scenarioIssue} from './scenario-catalog';

// Collection cells commit their own snapshot after the input event. Read the
// current editor through context so controlled inputs never restore stale text.
const GroupEditorContext=createContext<{index:number|null;content:ReactNode}|null>(null);
function GroupEditorPanel({index}:{index:number}){
 useWorkbenchTranslation();
 const editor=useContext(GroupEditorContext);
 return editor?.index===index?editor.content:null;
}

/** Summaries stay readable; the selected group's form expands directly below its row. */
export const ProjectTerminalGroups=memo(function ProjectTerminalGroups({profile,resources,selectedIndex,onSelect,onChange,onManageScenarios,adapter,config,onConfigChange,onLibrary,onError}:{adapter:ProjectAdapter;config:ProjectConfig;onConfigChange:(config:ProjectConfig)=>void;onLibrary:(resourceId?:string,kind?:SharedResourceKind)=>void;onError:(error:unknown)=>void;profile:Profile;resources:Record<string,string>;onManageScenarios:(reference?:string)=>void;selectedIndex:number|null;onSelect:(index:number|null)=>void;onChange:(groups:GroupConfig[])=>void}){
 useWorkbenchTranslation();
 const choices=scenarioChoices(resources);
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
 const label=t('terminals:group',{index:(selectedIndex??0)+1});
 const groupEditor=selected&&<section key={selectedIndex} id={editorId} ref={attachEditor} className="project-group-editor" aria-label={t('terminals:editGroup',{label})}>
   <div className="project-section-toolbar"><h3>{t('terminals:editGroup',{label})} · {selected.name||t('terminals:unnamedGroup')}</h3><Button variant="ghost" onPress={closeEditor}>{t('terminals:collapseEditor')}</Button></div>
   <p className="hint">{t('terminals:editHint')}</p>
   <ProjectGroupBasics group={selected} label={label} onChange={edit}/>
   <ProjectConnectionSettings {...{adapter,config,onLibrary,onError,onManageScenarios,onConfigChange}} groupIndex={selectedIndex!}/>
  </section>;
 return <section aria-label={t('terminals:manageGroups')}>
  <div className="project-section-toolbar project-group-toolbar"><div className="project-group-heading"><h3>{t('terminals:mixedGroups')}</h3><span className="hint">{t('terminals:groupSummary',{groups:formatNumber(profile.groups.length),terminals:formatNumber(profile.groups.reduce((sum,group)=>sum+group.count,0))})}</span></div><Button tone="accent" onPress={()=>{const next={...config,profile:{...profile,groups:[...profile.groups,{name:t('terminals:newGroup'),version:'2019' as const,range:{start:'00000000000000000001',end:'00000000000000000001'},count:1,server:{transport:profile.server.transport}}]}};onConfigChange(inheritGroupServer(next,profile.groups.length));showEditor(profile.groups.length);}}><Plus size={16}/>{t('terminals:addGroup')}</Button></div>
  <GroupEditorContext.Provider value={{index:selectedIndex,content:groupEditor}}><div ref={table} className="project-group-table"><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label={t('shell:terminalGroups')} selectionMode="none">
   <Table.Header><Table.Column id="identity" isRowHeader>{t('terminals:groupProtocol')}</Table.Column><Table.Column id="range">{t('terminals:phoneRange')}</Table.Column><Table.Column id="count">{t('terminals:quantity')}</Table.Column><Table.Column id="server">{t('terminals:target')}</Table.Column><Table.Column id="scenario">{t('shell:scenario')}</Table.Column><Table.Column id="actions" aria-label={t('terminals:groupActions')}/></Table.Header>
   <Table.Body>{profile.groups.flatMap((group,index)=>{
    const server=groupServer(config,index);const binding=bindingFor(config,{type:'groupServer',index});const scenario=group.scenario??profile.scenario;const expanded=index===selectedIndex;const range=inspectGroupRange(group);
    const toggle=()=>expanded?closeEditor():showEditor(index);
    const row=<ExpandableTableRow key={`group-${index}`} id={`group-${index}`} textValue={group.name||t('terminals:group',{index:index+1})} className="project-group-row" expanded={expanded} onToggle={toggle}>
     <Table.Cell><div className="table-cell-stack"><strong>{group.name||t('terminals:group',{index:index+1})}</strong><small>JT/T 808 · {group.version}</small></div></Table.Cell>
     <Table.Cell><div className="group-range"><small>{t('terminals:rangeStart')}</small><code>{group.range.start}</code><small>{t('terminals:rangeEnd')}</small><code>{group.range.end}</code></div></Table.Cell>
     <Table.Cell><div className="table-cell-stack"><span className="table-count">{formatNumber(group.count)}</span>{Object.keys(range.errors).length>0&&<Chip size="sm" variant="soft" color="warning">{t('terminals:rangeNeedsCheck')}</Chip>}</div></Table.Cell>
     <Table.Cell><div className="table-cell-stack"><div className="group-target"><Chip size="sm" variant="soft" color={server.transport==='udp'?'warning':'accent'}>{server.transport.toUpperCase()}</Chip><code>{server.host}:{server.port??t('terminals:missingPort')}</code></div><small>{binding&&!binding.inherited?`${binding.name} · v${binding.revision}`:inheritsServer(config,index)?t('terminals:inheritProject'):t('terminals:override')}</small></div></Table.Cell>
     <Table.Cell><div className="table-cell-stack group-scenario" title={scenario}><span>{scenarioTitle(scenario,choices)}</span><small className={scenarioIssue(resolveScenario(scenario,choices),[group.version])?'warning':''}>{scenarioIssue(resolveScenario(scenario,choices),[group.version])?t('terminals:unavailableScenario'):group.scenario!==undefined?t('terminals:groupOverride'):t('terminals:inheritScenario')}</small></div></Table.Cell>
     <Table.Cell><div className="table-row-actions"><Button variant="ghost" tone={expanded?undefined:"accent"} isIconOnly data-group-editor={index} aria-label={t(expanded?'terminals:collapseGroup':'terminals:editGroupIndex',{index:index+1})} aria-expanded={expanded} aria-controls={expanded?editorId:undefined} title={t(expanded?'terminals:collapseNamed':'terminals:editNamed',{name:group.name||t('terminals:group',{index:index+1})})} onPress={toggle}>{expanded?<ChevronUp size={16}/>:<Pencil size={16}/>}</Button><Button variant="ghost" tone="danger" isIconOnly aria-label={t('terminals:deleteGroup',{index:index+1})} title={t('terminals:removeGroupHint')} onPress={()=>remove(index)}><Trash2 size={16}/></Button></div></Table.Cell>
    </ExpandableTableRow>;
    // Only disable selection on the detail row: all form controls remain interactive.
    return expanded?[row,<Table.Row key={`editor-${index}`} id={`editor-${index}`} className="project-group-detail-row" textValue={t('terminals:editGroupIndex',{index:index+1})} isDisabled disabledBehavior="selection"><Table.Cell colSpan={6}><GroupEditorPanel index={index}/></Table.Cell></Table.Row>]:[row];
   })}</Table.Body>
  </Table.Content></Table.ScrollContainer></Table></div></GroupEditorContext.Provider>
 </section>;
});

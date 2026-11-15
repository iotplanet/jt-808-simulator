import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {Table} from '@heroui/react/table';
import {Chip} from '@heroui/react/chip';
import {CheckCircle2,Circle} from 'lucide-react';
import type {SharedResourceKind,SharedResourceSummary} from './contracts';
import {Button} from './ui';

/** Compare resources before selecting; keyboard and row selection share one handler. */
export function SharedResourceSelectionTable({kind,entries,selected,selectedRevision,loading,disabled,onSelect}:{
 kind:SharedResourceKind;entries:SharedResourceSummary[];selected:string;selectedRevision?:number;loading:boolean;disabled:boolean;
 onSelect:(resource:SharedResourceSummary)=>void;
}){
 useWorkbenchTranslation();
 const isSelected=(item:SharedResourceSummary)=>item.id===selected&&(selectedRevision===undefined||item.revision===selectedRevision);
 const rowKey=(item:SharedResourceSummary)=>`resource:${item.id}`;
 return <div className="shared-resource-choice-table"><Table variant="primary" className="wb-table"><Table.ScrollContainer>
  <Table.Content aria-label={kind==='server'?t('scenarios:resources.chooseServer'):t('scenarios:resources.chooseScenario')} aria-busy={loading} selectionMode="single" selectionBehavior="replace" disallowEmptySelection selectedKeys={entries.some(isSelected)?new Set([`resource:${selected}`]):new Set()} disabledKeys={loading||disabled?entries.map(rowKey):[]} onSelectionChange={keys=>{
   if(keys==='all')return;
   const key=[...keys][0],item=entries.find(item=>rowKey(item)===key);
   if(item)onSelect(item);
  }}>
   <Table.Header>
    <Table.Column id="selected" aria-label={t('scenarios:resources.chooseResource')}/>
    <Table.Column id="name" isRowHeader>{t('scenarios:resources.name')}</Table.Column>
    {kind==='server'&&<Table.Column id="host">{t('scenarios:resources.host')}</Table.Column>}
    {kind==='server'&&<Table.Column id="tcp">TCP</Table.Column>}
    {kind==='server'&&<Table.Column id="udp">UDP</Table.Column>}
    {kind==='scenario'&&<Table.Column id="editions">{t('scenarios:resources.versions')}</Table.Column>}
    <Table.Column id="version">{t('scenarios:resources.version')}</Table.Column>
   </Table.Header>
   <Table.Body>{entries.map(item=><Table.Row key={rowKey(item)} id={rowKey(item)} textValue={item.name} onAction={()=>onSelect(item)}>
    <Table.Cell><Button variant="ghost" isIconOnly isDisabled={loading||disabled} aria-label={t('scenarios:resources.chooseNamed',{name:item.name})} onPress={()=>onSelect(item)}>{isSelected(item)?<CheckCircle2 size={16}/>:<Circle size={16}/>}</Button></Table.Cell>
    <Table.Cell><div className="table-cell-stack shared-resource-choice-name"><strong>{item.name}</strong>{item.description&&<small title={item.description}>{item.description}</small>}</div></Table.Cell>
    {kind==='server'&&<Table.Cell><code className="shared-resource-choice-host">{item.server?.host??'—'}</code></Table.Cell>}
    {kind==='server'&&<Table.Cell><span className="mono shared-resource-choice-port">{item.server?.tcpPort??'—'}</span></Table.Cell>}
    {kind==='server'&&<Table.Cell><span className="mono shared-resource-choice-port">{item.server?.udpPort??'—'}</span></Table.Cell>}
    {kind==='scenario'&&<Table.Cell><span className="shared-resource-choice-editions">{item.compatibleVersions?.join(' / ')||t('scenarios:resources.preflight')}</span></Table.Cell>}
    <Table.Cell><Chip size="sm" variant="soft" color="accent">v{item.revision}</Chip></Table.Cell>
   </Table.Row>)}</Table.Body>
  </Table.Content>
 </Table.ScrollContainer></Table></div>;
}

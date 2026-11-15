import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {InlineAlert} from './inline-alert';
import type {ComponentProps,ReactNode} from 'react';
import {Select} from '@heroui/react/select';
import {ListBox} from '@heroui/react/list-box';
import {Label} from '@heroui/react/label';
import {Description} from '@heroui/react/description';
import {Header} from '@heroui/react/header';
import {FileCode2,Library,RefreshCw,RotateCcw} from 'lucide-react';
import {Button} from './ui';
import {PageNavigation} from './page-navigation';
import type {Edition,SharedResourceSummary} from './contracts';
import {resolveScenario,scenarioChoices,scenarioIssue,scenarioTitle} from './scenario-catalog';
import {sharedScenarioIssue} from './project-scenario-selection';
import {FieldHelpLabel} from './field-help';
import './scenario-picker.css';

export interface ScenarioLibraryOptions {
 entries:SharedResourceSummary[];total:number;page:number;loading:boolean;applying:boolean;error?:string;
 onOpenChange:(open:boolean)=>void;onPageChange:(page:number)=>void;onRetry:()=>void;
 onSelect:(resource:SharedResourceSummary)=>void;onManage:()=>void;
}
interface Props {
 label:string;ariaLabel?:string;value:string|undefined;onChange:(reference:string|undefined)=>void;
 resources:Record<string,string>;versions:readonly Edition[];inherit?:{reference:string|undefined};
 onManageResources:(reference?:string)=>void;className?:string;library?:ScenarioLibraryOptions;
 origin?:{name:string;revision:number};
 heading?:ReactNode;actions?:ReactNode;help?:ReactNode;variant?:ComponentProps<typeof Select>['variant'];
}
export function ScenarioPicker({label,ariaLabel=label,value,onChange,resources,versions,inherit,onManageResources,className='',library,origin,heading,actions,help,variant}:Props){
 useWorkbenchTranslation();
 const choices=scenarioChoices(resources);
 const inherited=Boolean(inherit&&value===undefined);
 const inheritanceIssue=inherit?scenarioIssue(resolveScenario(inherit.reference,choices),versions):undefined;
 const current=resolveScenario(inherited?inherit?.reference:value,choices);
 const issue=scenarioIssue(current,versions);
 const title=origin?`${origin.name} · v${origin.revision}`:current.title;
 const currentLabel=inherited?t('scenarios:picker.inherited',{title:title}):title;
 const hasUnknown=value!==undefined&&!choices.some(choice=>choice.reference===value);
 const canRestore=Boolean(inherit&&!inherited);
 const manageButton=<Button size="sm" variant="secondary" tone="accent" isDisabled={library?.applying} onPress={()=>onManageResources(current.source==='project'?current.reference:undefined)}>{current.source==='project'?<FileCode2 size={14}/>:<Library size={14}/>} {current.source==='project'?(origin?t('scenarios:picker.viewSource'):t('scenarios:picker.edit')):t('scenarios:picker.manage')}</Button>;
 const items=(source:'builtin'|'project')=>choices.filter(choice=>choice.source===source).map(choice=>{
  const unavailable=scenarioIssue(choice,versions);
  return <ListBox.Item key={choice.reference} id={`scenario:${choice.reference}`} data-value={choice.reference} textValue={`${choice.title} ${choice.reference}`} isDisabled={Boolean(unavailable)}>
   <div className="scenario-option"><Label>{choice.title}</Label><Description>{unavailable??choice.description}</Description><span className="scenario-option-meta">{choice.versions?choice.versions.join(' / '):choice.reference}</span></div><ListBox.ItemIndicator/>
  </ListBox.Item>;
 });
 return <div className={`scenario-field${heading?' scenario-field-with-heading':''} ${className}`}>
  {heading&&<div className="shared-resource-picker-heading scenario-picker-heading">{heading}{manageButton}</div>}
  <Select variant={variant} className="wb-select" aria-label={ariaLabel} value={value===undefined?(inherit?'inherit':null):`scenario:${value}`} onOpenChange={library?.onOpenChange} isDisabled={library?.applying} onChange={key=>{if(key===null)return;const id=String(key);if(id.startsWith('shared:')){const resource=library?.entries.find(item=>`shared:${item.id}`===id);if(resource)library?.onSelect(resource);return;}onChange(key==='inherit'?undefined:id.slice('scenario:'.length));}} isInvalid={Boolean(issue)}>
   {help?<FieldHelpLabel label={label}>{help}</FieldHelpLabel>:<Label>{label}</Label>}
   <Select.Trigger aria-label={ariaLabel}><Select.Value>{()=>currentLabel}</Select.Value><Select.Indicator/></Select.Trigger>
   <Select.Popover className="scenario-picker-popover"><ListBox aria-label={t('scenarios:picker.choices',{label:ariaLabel})}>
    {inherit&&<ListBox.Section aria-label={t('scenarios:picker.inheritSettings')}><ListBox.Item id="inherit" data-value="inherit" textValue={t('scenarios:picker.inheritNamed',{title:scenarioTitle(inherit.reference,choices)})} isDisabled={Boolean(inheritanceIssue)}><div className="scenario-option"><Label>{t('scenarios:picker.inheritDefault')}</Label><Description>{inheritanceIssue??t('scenarios:picker.inheritDescription',{title:scenarioTitle(inherit.reference,choices)})}</Description></div><ListBox.ItemIndicator/></ListBox.Item></ListBox.Section>}
    {hasUnknown&&<ListBox.Section aria-label={t('scenarios:picker.currentReference')}><ListBox.Item id={`scenario:${value}`} textValue={currentLabel} isDisabled><div className="scenario-option"><Label>{currentLabel}</Label><Description>{current.issue}</Description></div></ListBox.Item></ListBox.Section>}
    {library&&<ListBox.Section aria-label={t('scenarios:picker.sharedScenarios')}><Header>{t('scenarios:picker.sharedHeading')}</Header>{library.entries.length?library.entries.map(resource=>{const unavailable=sharedScenarioIssue(resource,versions);return <ListBox.Item key={resource.id} id={`shared:${resource.id}`} data-value={`shared:${resource.id}`} textValue={`${resource.name} v${resource.revision}`} isDisabled={Boolean(unavailable)||library.loading}>
     <div className="scenario-option"><Label>{resource.name}<span className="scenario-option-version">v{resource.revision}</span></Label><Description>{unavailable??(resource.description||t('scenarios:picker.pinnedNote'))}</Description><span className="scenario-option-meta">{resource.compatibleVersions?.join(' / ')} · {t('scenarios:picker.sharedResource')}</span></div><ListBox.ItemIndicator/>
    </ListBox.Item>;}):<ListBox.Item id="shared-status" textValue={t('scenarios:picker.sharedStatus')} isDisabled><Description>{library.loading?t('scenarios:picker.loading'):library.error?t('scenarios:picker.loadErrorNote'):t('scenarios:picker.noShared')}</Description></ListBox.Item>}</ListBox.Section>}
    <ListBox.Section aria-label={t('scenarios:picker.builtin')}><Header>{t('scenarios:picker.builtinHeading')}</Header>{items('builtin')}</ListBox.Section>
    {choices.some(choice=>choice.source==='project')&&<ListBox.Section aria-label={t('scenarios:picker.project')}><Header>{t('scenarios:picker.projectHeading')}</Header>{items('project')}</ListBox.Section>}
   </ListBox>{library&&<div className="scenario-library-footer">{library.error?<InlineAlert status="danger" role="status" title={t('scenarios:picker.loadError')}>{library.error}</InlineAlert>:<PageNavigation compact label={t('scenarios:picker.pagination',{label:ariaLabel})} page={library.page} pageCount={Math.ceil(library.total/20)} summary={t('scenarios:picker.total',{count:library.total})} onPageChange={library.onPageChange} isDisabled={library.loading}/>}<div className="scenario-library-actions"><Button size="sm" variant="ghost" isDisabled={library.loading} onPress={library.onRetry}><RefreshCw size={13}/>{t('scenarios:picker.refresh')}</Button><Button size="sm" variant="ghost" onPress={library.onManage}><Library size={13}/>{t('scenarios:picker.manageShared')}</Button></div></div>}</Select.Popover>
   <Description>{library?.applying?t('scenarios:picker.applying'):<>{inherited?t('scenarios:picker.inheritedNote'):''}{origin?t('scenarios:picker.pinnedVersion'):current.description}{current.source==='builtin'&&t('scenarios:picker.supports',{versions:current.versions!.join(' / ')})}</>}</Description>
  </Select>
  {current.reference&&!origin&&<code className="scenario-reference" title={current.reference}>{current.reference}</code>}
  {issue&&<InlineAlert status="warning" role="status" title={t('scenarios:picker.adjust')}>{issue}</InlineAlert>}
  {(!heading||canRestore||actions)&&<div className="scenario-resource-link">
   {canRestore&&<Button size="sm" variant="secondary" isDisabled={Boolean(library?.applying||inheritanceIssue)} title={inheritanceIssue??t('scenarios:picker.restoreHint')} onPress={()=>onChange(undefined)}><RotateCcw size={14}/>{t('scenarios:picker.restore')}</Button>}
   {!heading&&manageButton}{actions}
   {!heading&&!choices.some(choice=>choice.source==='project')&&<span>{library?t('scenarios:picker.chooseSharedHint'):t('scenarios:picker.customHint')}</span>}
  </div>}
  {canRestore&&inheritanceIssue&&<InlineAlert status="warning" role="status" title={t('scenarios:picker.cannotInherit')}>{inheritanceIssue}</InlineAlert>}
 </div>;
}

import {useMemo} from 'react';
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
import {resolveScenario,scenarioChoices,scenarioIssue,scenarioTitle,type ScenarioChoice} from './scenario-catalog';
import {sharedScenarioIssue} from './project-scenario-selection';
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
 heading?:ReactNode;actions?:ReactNode;variant?:ComponentProps<typeof Select>['variant'];
}
export function ScenarioPicker({label,ariaLabel=label,value,onChange,resources,versions,inherit,onManageResources,className='',library,origin,heading,actions,variant}:Props){
 const choices=useMemo(()=>scenarioChoices(resources),[resources]);
 const inherited=Boolean(inherit&&value===undefined);
 const inheritanceIssue=inherit?scenarioIssue(resolveScenario(inherit.reference,choices),versions):undefined;
 const current=resolveScenario(inherited?inherit?.reference:value,choices);
 const issue=scenarioIssue(current,versions);
 const title=origin?`${origin.name} · v${origin.revision}`:current.title;
 const currentLabel=inherited?`继承 · ${title}`:title;
 const hasUnknown=value!==undefined&&!choices.some(choice=>choice.reference===value);
 const canRestore=Boolean(inherit&&!inherited);
 const manageButton=<Button size="sm" variant="secondary" tone="accent" isDisabled={library?.applying} onPress={()=>onManageResources(current.source==='project'?current.reference:undefined)}>{current.source==='project'?<FileCode2 size={14}/>:<Library size={14}/>} {current.source==='project'?(origin?'查看场景原文':'编辑此场景'):'管理场景资源'}</Button>;
 const items=(source:'builtin'|'project')=>choices.filter(choice=>choice.source===source).map(choice=>{
  const unavailable=scenarioIssue(choice,versions);
  return <ListBox.Item key={choice.reference} id={`scenario:${choice.reference}`} data-value={choice.reference} textValue={`${choice.title} ${choice.reference}`} isDisabled={Boolean(unavailable)}>
   <div className="scenario-option"><Label>{choice.title}</Label><Description>{unavailable??choice.description}</Description><span className="scenario-option-meta">{choice.versions?choice.versions.join(' / '):choice.reference}</span></div><ListBox.ItemIndicator/>
  </ListBox.Item>;
 });
 return <div className={`scenario-field${heading?' scenario-field-with-heading':''} ${className}`}>
  {heading&&<div className="shared-resource-picker-heading scenario-picker-heading">{heading}{manageButton}</div>}
  <Select variant={variant} className="wb-select" aria-label={ariaLabel} value={value===undefined?(inherit?'inherit':null):`scenario:${value}`} onOpenChange={library?.onOpenChange} isDisabled={library?.applying} onChange={key=>{if(key===null)return;const id=String(key);if(id.startsWith('shared:')){const resource=library?.entries.find(item=>`shared:${item.id}`===id);if(resource)library?.onSelect(resource);return;}onChange(key==='inherit'?undefined:id.slice('scenario:'.length));}} isInvalid={Boolean(issue)}>
   <Label>{label}</Label>
   <Select.Trigger aria-label={ariaLabel}><Select.Value>{()=>currentLabel}</Select.Value><Select.Indicator/></Select.Trigger>
   <Select.Popover className="scenario-picker-popover"><ListBox aria-label={`${ariaLabel}可选场景`}>
    {inherit&&<ListBox.Section aria-label="继承设置"><ListBox.Item id="inherit" data-value="inherit" textValue={`继承项目默认场景 ${scenarioTitle(inherit.reference,choices)}`} isDisabled={Boolean(inheritanceIssue)}><div className="scenario-option"><Label>继承项目默认场景</Label><Description>{inheritanceIssue??`${scenarioTitle(inherit.reference,choices)} · 项目默认场景修改后本组随之更新。`}</Description></div><ListBox.ItemIndicator/></ListBox.Item></ListBox.Section>}
    {hasUnknown&&<ListBox.Section aria-label="当前引用"><ListBox.Item id={`scenario:${value}`} textValue={currentLabel} isDisabled><div className="scenario-option"><Label>{currentLabel}</Label><Description>{current.issue}</Description></div></ListBox.Item></ListBox.Section>}
    {library&&<ListBox.Section aria-label="公共资源场景"><Header>公共场景库 · 当前账号共享</Header>{library.entries.length?library.entries.map(resource=>{const unavailable=sharedScenarioIssue(resource,versions);return <ListBox.Item key={resource.id} id={`shared:${resource.id}`} data-value={`shared:${resource.id}`} textValue={`${resource.name} v${resource.revision}`} isDisabled={Boolean(unavailable)||library.loading}>
     <div className="scenario-option"><Label>{resource.name}<span className="scenario-option-version">v{resource.revision}</span></Label><Description>{unavailable??(resource.description||'选用后保存固定版本，资源库修改不会自动更新项目。')}</Description><span className="scenario-option-meta">{resource.compatibleVersions?.join(' / ')} · 公共资源</span></div><ListBox.ItemIndicator/>
    </ListBox.Item>;}):<ListBox.Item id="shared-status" textValue="公共场景状态" isDisabled><Description>{library.loading?'正在读取公共场景…':library.error?'公共场景读取失败，请在下方重试。':'尚无公共场景，可前往公共资源新建。'}</Description></ListBox.Item>}</ListBox.Section>}
    <ListBox.Section aria-label="内置场景"><Header>内置场景 · 开箱即用</Header>{items('builtin')}</ListBox.Section>
    {choices.some(choice=>choice.source==='project')&&<ListBox.Section aria-label="项目场景"><Header>项目场景 · 当前项目资源</Header>{items('project')}</ListBox.Section>}
   </ListBox>{library&&<div className="scenario-library-footer">{library.error?<span role="status" className="warning">{library.error}</span>:<PageNavigation compact label={`${ariaLabel}公共场景分页`} page={library.page} pageCount={Math.ceil(library.total/20)} summary={`公共场景共 ${library.total} 项`} onPageChange={library.onPageChange} isDisabled={library.loading}/>}<div className="scenario-library-actions"><Button size="sm" variant="ghost" isDisabled={library.loading} onPress={library.onRetry}><RefreshCw size={13}/>刷新场景</Button><Button size="sm" variant="ghost" onPress={library.onManage}><Library size={13}/>管理公共场景</Button></div></div>}</Select.Popover>
   <Description>{library?.applying?'正在将公共场景写入项目草稿…':<>{inherited?'继承项目默认场景。':''}{origin?'公共资源固定版本；保存项目后生效。':current.description}{current.source==='builtin'&&` 支持 ${current.versions!.join(' / ')}。`}</>}</Description>
  </Select>
  {current.reference&&!origin&&<code className="scenario-reference" title={current.reference}>{current.reference}</code>}
  {issue&&<p role="status" className="scenario-warning">{issue}</p>}
  {(!heading||canRestore||actions)&&<div className="scenario-resource-link">
   {canRestore&&<Button size="sm" variant="secondary" isDisabled={Boolean(library?.applying||inheritanceIssue)} title={inheritanceIssue??'取消本组场景覆盖，重新跟随项目默认场景'} onPress={()=>onChange(undefined)}><RotateCcw size={14}/>恢复继承</Button>}
   {!heading&&manageButton}{actions}
   {!heading&&!choices.some(choice=>choice.source==='project')&&<span>{library?'公共场景可直接从下拉框选择。':'自定义场景可在“场景资源”中导入或编写。'}</span>}
  </div>}
  {canRestore&&inheritanceIssue&&<p role="status" className="scenario-warning">无法继承项目默认场景：{inheritanceIssue}</p>}
 </div>;
}

export function BuiltinScenarioGuide(){
 const choices=useMemo(()=>scenarioChoices({}),[]);
 return <div className="scenario-guide" aria-label="内置场景说明">{choices.map((choice:ScenarioChoice)=><section key={choice.reference}><strong>{choice.title}</strong><span className="scenario-guide-versions">{choice.versions!.join(' / ')}</span><p>{choice.description}</p><code>{choice.reference}</code></section>)}</div>;
}

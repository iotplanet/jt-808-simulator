import {InlineAlert} from './inline-alert';
import {useDeferredValue,useMemo,useState} from 'react';
import {Popover} from '@heroui/react/popover';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {TextField} from '@heroui/react/textfield';
import {InputGroup} from '@heroui/react/input-group';
import {BookOpen,CheckCircle2,Clock3,FileJson,FilePlus2,MapPin,TriangleAlert} from 'lucide-react';
import type {Edition} from './contracts';
import {Button,Checkbox,Input,Label,Select,SelectOption} from './ui';
import {CodeEditor} from './code-editor';
import {FieldHelpLabel} from './field-help';
import {createScenarioTemplate,inspectScenarioText,newScenarioTemplate,scenarioTemplates,templateCommonIssue,templateErrors,type ScenarioTemplateDraft,type ScenarioTemplateId} from './scenario-authoring';
import './scenario-authoring.css';

export function ScenarioTemplateForm({value,onChange,resources,versions,onCreate,onCancel,onGuide,destination='project'}:{destination?:'project'|'library';value:ScenarioTemplateDraft;onChange:(value:ScenarioTemplateDraft)=>void;resources:Record<string,string>;versions:readonly Edition[];onCreate:()=>void;onCancel:()=>void;onGuide:()=>void}){
 const [preview,setPreview]=useState(false);
 const errors=useMemo(()=>templateErrors(value,resources,versions),[value,resources,versions]);
 const template=scenarioTemplates.find(item=>item.id===value.template)!;
 const compatibility=templateCommonIssue(value,versions);
 const content=useMemo(()=>errors.length?'':createScenarioTemplate(value),[value,errors]);
 const change=(patch:Partial<ScenarioTemplateDraft>)=>onChange({...value,...patch});
 const field=(key:'name'|'path'|'heartbeatInterval'|'locationInterval'|'count'|'latitude'|'longitude',label:string,hint?:string)=>{
  const coordinate=key==='latitude'||key==='longitude';
  return <TextField fullWidth variant="secondary" className="scenario-template-field" value={value[key]} onChange={text=>change({[key]:text})}>
   {hint?<FieldHelpLabel label={label}><p>{hint}</p></FieldHelpLabel>:<Label>{label}</Label>}
   {coordinate?<InputGroup fullWidth><InputGroup.Input aria-label={label} inputMode="decimal"/><InputGroup.Suffix>°</InputGroup.Suffix></InputGroup>:<Input aria-label={label} inputMode={key==='count'?'numeric':undefined}/>}
  </TextField>;
 };
 return <form className="scenario-template-form" aria-label="从模板新建场景" onSubmit={event=>{event.preventDefault();if(!errors.length)onCreate();}}>
  <header className="scenario-template-heading"><div><h3><FilePlus2 size={16}/>从模板新建场景</h3><p>选择交互模板，填写参数后进入可视化编排。</p></div><div className="scenario-template-actions"><Button variant="ghost" onPress={onGuide}><BookOpen size={14}/>编写指南</Button><Button variant="secondary" onPress={onCancel}>返回可视化编排</Button></div></header>
  <Card className="scenario-template-card"><Card.Header><Card.Title><FileJson size={16}/>基本信息</Card.Title><div className="scenario-template-versions"><span>适用协议</span>{template.versions.map(version=><Chip key={version} size="sm" variant="soft" color="accent">{version}</Chip>)}</div></Card.Header><Card.Content>
   <div className="scenario-template-fields"><Label className="scenario-template-selector">场景模板<Select variant="secondary" aria-label="场景模板" value={value.template} onValueChange={template=>{const next=newScenarioTemplate(resources,template as ScenarioTemplateId);change({template:next.template,name:next.name,path:next.path,useCommon:false});}}>{scenarioTemplates.map(item=><SelectOption key={item.id} value={item.id}>{item.title}</SelectOption>)}</Select></Label>{field('name','场景名称')}{destination==='project'&&field('path','新场景资源路径','保存在当前项目中，已有资源不会被覆盖。')}</div>
   <p className="scenario-template-summary">{template.description}</p>
  </Card.Content></Card>
  {value.template!=='connection-smoke'&&<div className="scenario-template-parameters">
   <Card className="scenario-template-card" data-tone="warning"><Card.Header><Card.Title><Clock3 size={16}/>发送频率</Card.Title><Chip size="sm" variant="soft" color="warning">独立周期</Chip></Card.Header><Card.Content className="scenario-template-inputs">{field('heartbeatInterval','心跳间隔','支持 ms、s、m、h，例如 30s、1m；每个周期第一轮立即执行。')}{field('locationInterval','位置上报间隔','支持 ms、s、m、h，例如 1s、500ms；批量场景表示每批的间隔。')}{value.template.startsWith('batch-')&&field('count','每批点数','1～65535；每批的逻辑位置点数。')}</Card.Content></Card>
   <Card className="scenario-template-card" data-tone="success"><Card.Header><Card.Title><MapPin size={16}/>起始位置</Card.Title><Chip size="sm" variant="soft" color="success">默认原地上报</Chip></Card.Header><Card.Content className="scenario-template-inputs">{field('latitude','起始纬度（度）','-90～90；负数表示南纬，最多 6 位小数。表单按度输入，生成时转换为协议整数。')}{field('longitude','起始经度（度）','-180～180；负数表示西经，最多 6 位小数。表单按度输入，生成时转换为协议整数。')}</Card.Content></Card>
  </div>}
  <InlineAlert status="accent" title={value.template==='connection-smoke'?'执行一次即可结束':'已包含完整注册鉴权流程'}>{value.template==='connection-smoke'?'此场景执行一次即结束，不会持续发送报文。':'模板包含注册、应答等待、鉴权码提取和鉴权，使用执行时的位置时间源。需要移动轨迹、断言或其他报文，可在生成后继续编排。'}</InlineAlert>
  {compatibility&&<InlineAlert status="warning" className="scenario-template-notice" title="此模板不能作为当前项目的公共场景">{compatibility} 仍可创建资源，之后单独分配给 2013 / 2019 分组。</InlineAlert>}
  {value.useCommon&&<InlineAlert status="accent" className="scenario-template-notice" title="保存项目后生效">若要在宿主重启后自动运行，自定义场景还需在“运行与恢复”中设置显式恢复场景。</InlineAlert>}
  {errors.length>0&&<InlineAlert status="warning" className="scenario-template-notice" title="请先修正模板参数"><ul className="scenario-authoring-issues" aria-label="模板参数提示">{errors.map(error=><li key={error}>{error}</li>)}</ul></InlineAlert>}
  <footer className="scenario-template-footer"><div className="scenario-template-save">{destination==='project'&&<Checkbox label="同时设为公共场景" checked={value.useCommon} disabled={Boolean(compatibility)} onChange={useCommon=>change({useCommon})}>同时设为公共场景</Checkbox>}<p>{destination==='project'?'勾选后只影响继承公共场景的分组；保存项目后再预检、启动。':'生成后可继续编辑，保存公共资源后供项目引用。'}</p></div><div className="scenario-template-actions"><Button variant="secondary" onPress={()=>setPreview(open=>!open)} aria-expanded={preview}><FileJson size={14}/>{preview?'收起 JSON 预览':'预览生成的 JSON'}</Button><Button type="submit" variant="primary" isDisabled={errors.length>0}><FilePlus2 size={14}/>{destination==='project'?'创建并进入编排':'生成并进入编排'}</Button></div></footer>
  {preview&&(content?<CodeEditor label="模板生成预览" filename={value.path} value={content} readOnly rows={14}/>:<p className="hint">修正上面的参数后即可预览。</p>)}
 </form>;
}

export function ScenarioTextDiagnostics({content,onGuide,compact=false}:{content:string;onGuide:()=>void;compact?:boolean}){
 const deferred=useDeferredValue(content);
 const diagnostics=useMemo(()=>inspectScenarioText(deferred),[deferred]);
 const pending=deferred!==content,hasErrors=diagnostics.some(item=>item.tone==='error');
 if(compact)return <section className="scenario-diagnostics-compact" aria-label="场景基础格式检查" aria-busy={pending}><Popover><Button variant="ghost" tone={hasErrors?'danger':diagnostics.length?'warning':undefined} aria-label="查看场景检查详情">{diagnostics.length?<TriangleAlert size={14}/>:<CheckCircle2 size={14}/>}<span>{pending?'正在检查…':hasErrors?`${diagnostics.length} 项检查提示`:diagnostics.length?'场景内容提示':'基础检查通过'}</span></Button><Popover.Content placement="top start" className="scenario-diagnostics-popover"><Popover.Dialog><Popover.Heading>场景基础检查</Popover.Heading>{pending?<p>正在检查场景…</p>:diagnostics.length>0?<ul>{diagnostics.map((item,index)=><li key={index} className={item.tone==='error'?'failure':'warning'}><code>{item.path}</code><p>第 {item.line} 行，第 {item.column} 列 · {item.message}</p></li>)}</ul>:<p>JSON、步骤字段和请求引用的基础检查通过。</p>}<p className="hint">此处不执行协议预检，也不会连接服务端。Rust 在保存时校验报文内容、变量绑定和版本兼容性；分配到项目后仍需预检。</p><Button variant="ghost" onPress={onGuide}>查看编写指南</Button></Popover.Dialog></Popover.Content></Popover><span className="scenario-preflight-note">未执行项目预检</span></section>;
 return <InlineAlert status={pending?'accent':hasErrors?'danger':diagnostics.length?'warning':'success'} className="scenario-text-diagnostics" aria-label="场景基础格式检查" aria-busy={pending} title={pending?'正在检查场景…':hasErrors?'场景基础格式需要修正':diagnostics.length?'场景内容提示':'场景基础格式检查通过'} actions={<Button variant="ghost" onPress={onGuide}>查看编写指南</Button>}>
  {!pending&&diagnostics.length>0&&<ul>{diagnostics.map((item,index)=><li key={index}><code>{item.path}</code><span>第 {item.line} 行，第 {item.column} 列 · {item.message}</span></li>)}</ul>}
  这里只检查 JSON、步骤字段和请求引用；报文内容、变量绑定及协议版本兼容性由 Rust 在保存和预检时完整校验。检查不会连接服务端。
 </InlineAlert>;
}

export {ScenarioAuthoringGuide} from './scenario-authoring-guide';

import {useDeferredValue,useMemo,useState} from 'react';
import {Table} from '@heroui/react/table';
import {Popover} from '@heroui/react/popover';
import {BookOpen,CheckCircle2,FilePlus2,TriangleAlert} from 'lucide-react';
import type {Edition} from './contracts';
import {Button,Checkbox,Details,Input,Label,Select,SelectOption} from './ui';
import {CodeEditor} from './code-editor';
import {createScenarioTemplate,inspectScenarioText,newScenarioTemplate,scenarioTemplates,stepDefinitions,templateCommonIssue,templateErrors,type ScenarioTemplateDraft,type ScenarioTemplateId} from './scenario-authoring';
import './scenario-authoring.css';

export function ScenarioTemplateForm({value,onChange,resources,versions,onCreate,onCancel,onGuide,destination='project'}:{destination?:'project'|'library';value:ScenarioTemplateDraft;onChange:(value:ScenarioTemplateDraft)=>void;resources:Record<string,string>;versions:readonly Edition[];onCreate:()=>void;onCancel:()=>void;onGuide:()=>void}){
 const [preview,setPreview]=useState(false);
 const errors=useMemo(()=>templateErrors(value,resources,versions),[value,resources,versions]);
 const template=scenarioTemplates.find(item=>item.id===value.template)!;
 const compatibility=templateCommonIssue(value,versions);
 const content=useMemo(()=>errors.length?'':createScenarioTemplate(value),[value,errors]);
 const change=(patch:Partial<ScenarioTemplateDraft>)=>onChange({...value,...patch});
 const field=(key:'name'|'path'|'heartbeatInterval'|'locationInterval'|'count'|'latitude'|'longitude',label:string,hint?:string)=><div className="scenario-template-field"><Label>{label}<Input aria-label={label} value={value[key]} onChange={event=>change({[key]:event.target.value})}/></Label>{hint&&<p className="hint">{hint}</p>}</div>;
 return <form className="scenario-template-form" aria-label="从模板新建场景" onSubmit={event=>{event.preventDefault();if(!errors.length)onCreate();}}>
  <div className="project-section-toolbar"><h3><FilePlus2 size={16}/>从模板新建场景</h3><Button variant="ghost" onPress={onGuide}><BookOpen size={14}/>编写指南</Button><Button onPress={onCancel}>返回可视化编排</Button></div>
  <div className="scenario-template-fields"><Label>场景模板<Select aria-label="场景模板" value={value.template} onValueChange={template=>{const next=newScenarioTemplate(resources,template as ScenarioTemplateId);change({template:next.template,name:next.name,path:next.path,useCommon:false});}}>{scenarioTemplates.map(item=><SelectOption key={item.id} value={item.id}>{item.title}</SelectOption>)}</Select></Label>{field('name','场景名称')}{destination==='project'&&field('path','新场景资源路径','保存在当前项目中，已有资源不会被覆盖。')}</div>
  <p className="scenario-template-summary">{template.description} <span>支持 {template.versions.join(' / ')}。</span></p>
  {value.template!=='connection-smoke'&&<div className="scenario-template-fields">{field('heartbeatInterval','心跳间隔','如 30s、1m；每个周期第一轮立即执行。')}{field('locationInterval','位置上报间隔','如 1s、500ms；批量场景表示每批的间隔。')}{value.template.startsWith('batch-')&&field('count','每批点数','1～65535；每批的逻辑位置点数。')}{field('latitude','起始纬度（度）','-90～90；负数表示南纬，最多 6 位小数。')}{field('longitude','起始经度（度）','-180～180；负数表示西经，最多 6 位小数。')}</div>}
  <p className="hint">{value.template==='connection-smoke'?'此场景执行一次即结束，不会持续发送报文。':'模板已包含注册、应答等待、鉴权码提取和鉴权。默认原地上报，使用执行时的位置时间源；需要移动轨迹、断言或其他报文时，可在生成后的可视化编排或 JSON 中继续修改。'}</p>
  {destination==='project'&&<Checkbox label="同时设为公共场景" checked={value.useCommon} disabled={Boolean(compatibility)} onChange={useCommon=>change({useCommon})}>同时设为公共场景（只影响继承公共场景的分组）</Checkbox>}
  {compatibility&&<p className="warning">{compatibility} 仍可创建资源，之后单独分配给 2013 / 2019 分组。</p>}
  {value.useCommon&&<p className="hint">保存项目后生效。若要在宿主重启后自动运行，自定义场景还需在“运行与恢复”中设置显式恢复场景。</p>}
  {errors.length>0&&<ul className="scenario-authoring-issues" aria-label="模板参数提示">{errors.map(error=><li key={error}>{error}</li>)}</ul>}
  <div className="project-toolbar"><Button type="submit" className="primary" isDisabled={errors.length>0}><FilePlus2 size={14}/>{destination==='project'?'创建并进入编排':'生成并进入编排'}</Button><Button onPress={()=>setPreview(open=>!open)} aria-expanded={preview}>{preview?'收起 JSON 预览':'预览生成的 JSON'}</Button><span className="hint">{destination==='project'?'进入可视化继续编辑，保存项目后再预检、启动。':'进入可视化继续编辑，保存公共资源后供项目引用。'}</span></div>
  {preview&&(content?<CodeEditor label="模板生成预览" filename={value.path} value={content} readOnly rows={14}/>:<p className="hint">修正上面的参数后即可预览。</p>)}
 </form>;
}

export function ScenarioTextDiagnostics({content,onGuide,compact=false}:{content:string;onGuide:()=>void;compact?:boolean}){
 const deferred=useDeferredValue(content);
 const diagnostics=useMemo(()=>inspectScenarioText(deferred),[deferred]);
 const pending=deferred!==content,hasErrors=diagnostics.some(item=>item.tone==='error');
 if(compact)return <section className="scenario-diagnostics-compact" aria-label="场景基础格式检查" aria-busy={pending}><Popover><Button variant="ghost" tone={hasErrors?'danger':diagnostics.length?'warning':undefined} aria-label="查看场景检查详情">{diagnostics.length?<TriangleAlert size={14}/>:<CheckCircle2 size={14}/>}<span>{pending?'正在检查…':hasErrors?`${diagnostics.length} 项检查提示`:diagnostics.length?'场景内容提示':'基础检查通过'}</span></Button><Popover.Content placement="top start" className="scenario-diagnostics-popover"><Popover.Dialog><Popover.Heading>场景基础检查</Popover.Heading>{pending?<p>正在检查场景…</p>:diagnostics.length>0?<ul>{diagnostics.map((item,index)=><li key={index} className={item.tone==='error'?'failure':'warning'}><code>{item.path}</code><p>第 {item.line} 行，第 {item.column} 列 · {item.message}</p></li>)}</ul>:<p>JSON、步骤字段和请求引用的基础检查通过。</p>}<p className="hint">此处不执行协议预检，也不会连接服务端。Rust 在保存时校验报文内容、变量绑定和版本兼容性；分配到项目后仍需预检。</p><Button variant="ghost" onPress={onGuide}>查看编写指南</Button></Popover.Dialog></Popover.Content></Popover><span className="scenario-preflight-note">未执行项目预检</span></section>;
 return <section className="scenario-text-diagnostics" aria-label="场景基础格式检查" aria-busy={pending}>
  <div className="scenario-diagnostic-heading">{diagnostics.length?<TriangleAlert size={14}/>:<CheckCircle2 size={14}/>}<strong>{pending?'正在检查场景…':hasErrors?'场景基础格式需要修正':diagnostics.length?'场景内容提示':'场景基础格式检查通过'}</strong><Button variant="ghost" onPress={onGuide}>查看编写指南</Button></div>
  {!pending&&diagnostics.length>0&&<ul>{diagnostics.map((item,index)=><li key={index} className={item.tone==='error'?'failure':'warning'}><code>{item.path}</code><span>第 {item.line} 行，第 {item.column} 列 · {item.message}</span></li>)}</ul>}
  <p className="hint">这里只检查 JSON、步骤字段和请求引用；报文内容、变量绑定及协议版本兼容性由 Rust 在保存和预检时完整校验。检查不会连接服务端。</p>
 </section>;
}

export function ScenarioAuthoringGuide({onCreate}:{onCreate:()=>void}){
 const [type,setType]=useState('send');
 const definition=stepDefinitions.find(item=>item.type===type)!;
 const messageExamples=useMemo(()=>{
  const regular=JSON.parse(createScenarioTemplate({template:'register-location',name:'完整位置场景',path:'scenarios/location.json',heartbeatInterval:'30s',locationInterval:'1s',count:'10',latitude:'31.230400',longitude:'121.473700',useCommon:false}));
  const batch=JSON.parse(createScenarioTemplate({template:'batch-location-normal',name:'批量位置场景',path:'scenarios/batch.json',heartbeatInterval:'30s',locationInterval:'1s',count:'10',latitude:'31.230400',longitude:'121.473700',useCommon:false}));
  const flatten=(steps:{type:string;steps?:unknown[];[key:string]:unknown}[]):Record<string,unknown>[]=>steps.flatMap(step=>[step,...(step.steps?flatten(step.steps as typeof steps):[])]);
  return [...flatten(regular.steps),...flatten(batch.steps)].filter(step=>step.type==='send').filter((step,index,all)=>all.findIndex(other=>(other.message as {type:string}).type===(step.message as {type:string}).type)===index);
 },[]);
 const [messageType,setMessageType]=useState('position');
 const messageExample=messageExamples.find(step=>(step.message as {type:string}).type===messageType)!;
 const messageLabels:Record<string,string>={registration:'0x0100 · 注册',authentication:'0x0102 · 鉴权',heartbeat:'0x0002 · 心跳',position:'0x0200 · 位置',batchLocation:'0x0704 · 批量位置'};
 return <div className="scenario-authoring-guide">
  <div className="project-section-toolbar"><h3>可视化编排，或从模板开始</h3><Button className="primary" onPress={onCreate}><FilePlus2 size={14}/>从模板新建</Button></div>
  <p className="hint">“新建场景”直接打开可视化编排；也可用模板生成注册、心跳和位置上报，再通过表单或 JSON 继续修改。TCP / UDP、目标地址、终端号码和协议版本在“终端配置”中设置，每个终端独立执行场景。</p>
  <ol className="scenario-authoring-flow"><li>从模板创建资源</li><li>在公共场景或分组场景中选择</li><li>保存项目 → 预检 → 启动</li></ol>
  <div className="scenario-guide-columns"><section><h3>文档怎么组成</h3><dl className="scenario-guide-facts"><dt>formatVersion</dt><dd>固定填写数字 <code>1</code>，表示场景文件格式版本。</dd><dt>name</dt><dd>场景的显示名称，可使用中文。</dd><dt>variables</dt><dd>可选的变量初值对象，例如 <code>{'{"expectedResult":0}'}</code>。号码、鉴权码等文本保持字符串。</dd><dt>steps</dt><dd>按顺序执行的步骤数组。每个步骤都要有唯一的 <code>id</code> 和受支持的 <code>type</code>；空数组不会进行任何交互。</dd></dl></section><CodeEditor label="最小完整场景示例" readOnly rows={14} value={JSON.stringify({formatVersion:1,name:'连接连通性检查',steps:[{id:'connect',type:'connect'},{id:'pause',type:'delay',duration:'100ms'},{id:'disconnect',type:'disconnect'}]},null,2)}/></div>
  <section className="scenario-guide-section"><h3>步骤速查 · 当前支持 {stepDefinitions.length} 种</h3><div className="scenario-guide-type"><Select aria-label="步骤类型速查" value={type} onValueChange={setType}>{stepDefinitions.map(item=><SelectOption key={item.type} value={item.type}>{item.type} · {item.title}</SelectOption>)}</Select></div><p>{definition.description}</p><p className="hint">以下示例是单个步骤，需放在文档的 steps 数组中；引用的发送步骤和变量需提前声明。所有步骤都需要 id、type，可选 alias 显示别名。id 在整份文档及嵌套步骤中都必须唯一；别名可用中文、可以重复，不参与请求引用。</p>
   <div className="scenario-guide-columns"><div><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label="步骤字段说明"><Table.Header><Table.Column isRowHeader>字段</Table.Column><Table.Column>填写说明</Table.Column></Table.Header><Table.Body><Table.Row key="alias"><Table.Cell><code>alias</code><small className="cell-secondary">可选 · 所有步骤通用</small></Table.Cell><Table.Cell>显示别名，例如“注册前等待 5 秒”。留空或省略时显示默认步骤名，不影响执行和请求引用。</Table.Cell></Table.Row>{definition.fields.map(field=><Table.Row key={field.key}><Table.Cell><code>{field.key}</code><small className="cell-secondary">{field.optional?'可选':'必填'}</small></Table.Cell><Table.Cell>{field.description}</Table.Cell></Table.Row>)}</Table.Body></Table.Content></Table.ScrollContainer></Table>{definition.fields.length===0&&<p className="hint">此步骤没有动作专有参数；id、type 必填，alias 可选。</p>}</div><CodeEditor label="步骤 JSON 示例" value={JSON.stringify(definition.example,null,2)} readOnly rows={14}/></div>
  </section>
  <section className="scenario-guide-section"><h3>报文内容和变量怎么写</h3><p className="hint">步骤的 type: "send" 表示发送动作，message.type 表示消息种类。message 是完整消息体，不需要在场景中手写协议头、校验或转义。先保留完整 data 形状，再通过 bindings 填入变量。</p><div className="scenario-guide-type"><Select aria-label="常用报文示例" value={messageType} onValueChange={setMessageType}>{messageExamples.map(step=>{const type=(step.message as {type:string}).type;return <SelectOption key={type} value={type}>{messageLabels[type]}</SelectOption>;})}</Select></div>
   <div className="scenario-guide-columns"><dl className="scenario-guide-facts"><dt>读取终端配置</dt><dd><code>terminal.registration</code>、<code>terminal.imei</code>、<code>terminal.softwareVersion</code>、<code>terminal.position</code> 等是执行器预置变量。旧版 IMEI / 软件版本为 null。</dd><dt>提取鉴权码</dt><dd>先发送注册，用 <code>extract</code> 从注册应答的 <code>/body/data/authenticationCode</code> 提取到 <code>authCode</code>。</dd><dt>绑定到发送字段</dt><dd><code>{'{"/data/authenticationCode":"authCode"}'}</code> 把变量写入已有字段；<code>{'{"/data":"position"}'}</code> 可替换整个 data。目标路径不能相互重叠。</dd><dt>作用域</dt><dd>loop / periodic 继承父级变量快照，子级提取值不回写父级；独立周期块不共享新提取的变量。先前请求也必须在可见的作用域中。</dd><dt>字段单位</dt><dd>JSON 经纬度为度 × 10⁶；南纬 / 西经通过 status 位 2 / 3 表示；速度为 0.1 km/h。模板表单自动完成经纬度转换。</dd></dl><CodeEditor label="常用报文发送示例" value={JSON.stringify(messageExample,null,2)} readOnly rows={18}/></div>
  </section>
  <Details summary="运行、重连与版本注意事项"><ul className="scenario-guide-notes"><li>时长写成字符串，支持 ms、s、m、h；wait / periodic 的时长必须大于零。</li><li>普通位置上报支持三版；批量位置 0x0704 仅支持 2013 / 2019。原始 Hex 不会随终端版本或号码自动调整。</li><li>根步骤只执行一次。持续发送应显式使用 periodic；持续运行项目不会反复执行整份场景。</li><li>send 提交成功不代表服务端接受；请结合 wait / assert 和最终请求结果判断。recordAndContinue 保留失败结果，不会把失败变成成功。</li><li>重连不会重放旧的注册、提取及业务步骤。需要自动恢复时，应显式配置独立可执行的恢复场景。</li><li>模板使用固定起始坐标、零位移；生成的位置时间由执行时的时间源决定，可在项目“连接与生成”中配置固定时间及随机种子。</li><li>基础格式提示用于辅助编辑，Rust 保存预检仍会校验完整消息体、变量及版本；保存配置和预检均不会发送业务报文。</li></ul></Details>
 </div>;
}

import {useMemo} from 'react';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {Table} from '@heroui/react/table';
import {Tabs} from '@heroui/react/tabs';
import {BookOpen,CheckCircle2,FileJson,FilePlus2,Info,KeyRound,Layers3,Link2,RadioTower,RefreshCw,Repeat2,Ruler,Send,Settings2,ShieldCheck} from 'lucide-react';
import {Button,Label,Select,SelectOption} from './ui';
import {CodeEditor} from './code-editor';
import {InlineAlert} from './inline-alert';
import {ScenarioStepIcon} from './scenario-step-icon';
import {useViewState} from './view-state';
import {createScenarioTemplate,stepDefinitions} from './scenario-authoring';

const sections=[['document','文档结构',FileJson],['steps','步骤速查',Layers3],['messages','报文示例',Send],['rules','执行规则',ShieldCheck]] as const;
type GuideSection=(typeof sections)[number][0];
const minimalScene=JSON.stringify({formatVersion:1,name:'连接连通性检查',steps:[{id:'connect',type:'connect'},{id:'pause',type:'delay',duration:'100ms'},{id:'disconnect',type:'disconnect'}]},null,2);
const messageLabels:Record<string,string>={registration:'0x0100 · 注册',authentication:'0x0102 · 鉴权',heartbeat:'0x0002 · 心跳',position:'0x0200 · 位置',batchLocation:'0x0704 · 批量位置'};

function GuideField({name,optional=false,detail}:{name:string;optional?:boolean;detail?:string}){
 return <span className="scenario-guide-field"><code>{name}</code><span className="scenario-guide-field-meta"><Chip size="sm" variant="soft" color={optional?'success':'warning'}>{optional?'可选':'必填'}</Chip>{detail&&<small>{detail}</small>}</span></span>;
}

export function ScenarioAuthoringGuide({onCreate}:{onCreate:()=>void}){
 const [active,setActive]=useViewState<GuideSection>('scenarioGuideSection','document');
 const [type,setType]=useViewState('scenarioGuideStep','send');
 const [messageType,setMessageType]=useViewState('scenarioGuideMessage','position');
 const definition=stepDefinitions.find(item=>item.type===type)!;
 const messageExamples=useMemo(()=>{
  const regular=JSON.parse(createScenarioTemplate({template:'register-location',name:'完整位置场景',path:'scenarios/location.json',heartbeatInterval:'30s',locationInterval:'1s',count:'10',latitude:'31.230400',longitude:'121.473700',useCommon:false}));
  const batch=JSON.parse(createScenarioTemplate({template:'batch-location-normal',name:'批量位置场景',path:'scenarios/batch.json',heartbeatInterval:'30s',locationInterval:'1s',count:'10',latitude:'31.230400',longitude:'121.473700',useCommon:false}));
  const flatten=(steps:{type:string;steps?:unknown[];[key:string]:unknown}[]):Record<string,unknown>[]=>steps.flatMap(step=>[step,...(step.steps?flatten(step.steps as typeof steps):[])]);
  return [...flatten(regular.steps),...flatten(batch.steps)].filter(step=>step.type==='send').filter((step,index,all)=>all.findIndex(other=>(other.message as {type:string}).type===(step.message as {type:string}).type)===index);
 },[]);
 const messageExample=messageExamples.find(step=>(step.message as {type:string}).type===messageType)!;
 return <div className="scenario-authoring-guide" aria-label="场景编写指南">
  <Card className="scenario-guide-start"><Card.Header className="scenario-guide-heading"><div><Card.Title><BookOpen size={17}/>从场景到终端运行</Card.Title><Card.Description>用可视化表单编排，也可从模板生成后继续编辑 JSON。</Card.Description></div><Button variant="primary" onPress={onCreate}><FilePlus2 size={14}/>从模板新建</Button></Card.Header><Card.Content>
   <ol className="scenario-authoring-flow">{[['创建场景','新建编排，或使用注册、心跳与位置模板。'],['分配给终端','在终端配置中选择项目默认或分组场景。'],['保存并运行','保存项目 → 预检 → 启动，每个终端独立执行。']].map(([title,description],index)=><li key={title}><Chip size="sm" variant="soft" color={index===2?'success':'accent'}>{index+1}</Chip><div><strong>{title}</strong><p>{description}</p></div></li>)}</ol>
  </Card.Content></Card>
  <Tabs variant="secondary" selectedKey={active} onSelectionChange={key=>setActive(String(key) as GuideSection)} className="scenario-guide-tabs">
   <Tabs.ListContainer><Tabs.List aria-label="编写指南章节">{sections.map(([id,title,Icon])=><Tabs.Tab key={id} id={id}><Tabs.Indicator/><Icon size={14}/>{title}</Tabs.Tab>)}</Tabs.List></Tabs.ListContainer>
   <Tabs.Panel id="document">{active==='document'&&<Card className="scenario-guide-card"><Card.Header className="scenario-guide-heading"><div><Card.Title><FileJson size={16}/>文档怎么组成</Card.Title><Card.Description>左侧是顶层字段，右侧是一份可直接参考的最小场景。</Card.Description></div><Chip size="sm" variant="soft" color="accent">格式版本 1</Chip></Card.Header><Card.Content className="scenario-guide-columns">
    <div><dl className="scenario-guide-facts">
     <div><dt><GuideField name="formatVersion" detail="数字"/></dt><dd>固定填写 <code>1</code>，表示场景文件格式版本。</dd></div>
     <div><dt><GuideField name="name" detail="文本"/></dt><dd>场景的显示名称，可使用中文。</dd></div>
     <div><dt><GuideField name="variables" optional detail="对象"/></dt><dd>初始变量，例如 <code>{'{"expectedResult":0}'}</code>。号码、鉴权码等文本保持字符串。</dd></div>
     <div><dt><GuideField name="steps" detail="数组"/></dt><dd>按顺序执行的步骤。每步需要唯一的 <code>id</code> 和受支持的 <code>type</code>；空数组不会进行交互。</dd></div>
    </dl><InlineAlert status="accent" className="scenario-guide-tip" title="连接参数在终端配置中设置">TCP / UDP、服务器地址、终端号码和协议版本无需写进场景。</InlineAlert></div>
    <CodeEditor label="最小完整场景示例" readOnly rows={14} value={minimalScene}/>
   </Card.Content></Card>}</Tabs.Panel>
   <Tabs.Panel id="steps">{active==='steps'&&<Card className="scenario-guide-card"><Card.Header className="scenario-guide-lookup"><Label className="scenario-guide-selector">步骤类型<Select variant="secondary" aria-label="步骤类型速查" value={type} onValueChange={setType}>{stepDefinitions.map(item=><SelectOption key={item.type} value={item.type}><span className="scenario-guide-step-option"><ScenarioStepIcon type={item.type}/><span>{item.type} · {item.title}</span></span></SelectOption>)}</Select></Label><Card.Description>{definition.description}</Card.Description></Card.Header><Card.Content>
    <div className="scenario-guide-columns"><div><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label="步骤字段说明"><Table.Header><Table.Column isRowHeader>字段</Table.Column><Table.Column>填写说明</Table.Column></Table.Header><Table.Body>
     <Table.Row key="id"><Table.Cell><GuideField name="id" detail="通用"/></Table.Cell><Table.Cell>步骤标识，在整份文档及嵌套步骤中都必须唯一；请求引用使用此值。</Table.Cell></Table.Row>
     <Table.Row key="type"><Table.Cell><GuideField name="type" detail="通用"/></Table.Cell><Table.Cell>当前类型填写 <code>{definition.type}</code>。</Table.Cell></Table.Row>
     <Table.Row key="alias"><Table.Cell><GuideField name="alias" optional detail="通用"/></Table.Cell><Table.Cell>显示别名，例如“注册前等待 5 秒”。可用中文、可以重复；省略时显示默认步骤名，不参与请求引用。</Table.Cell></Table.Row>
     {definition.fields.map(field=><Table.Row key={field.key}><Table.Cell><GuideField name={field.key} optional={field.optional}/></Table.Cell><Table.Cell>{field.description}</Table.Cell></Table.Row>)}
    </Table.Body></Table.Content></Table.ScrollContainer></Table>{definition.fields.length===0&&<p className="hint scenario-guide-footnote">此步骤没有动作专有参数。</p>}</div><figure className="scenario-guide-example"><CodeEditor label="步骤 JSON 示例" value={JSON.stringify(definition.example,null,2)} readOnly rows={14}/><figcaption className="scenario-guide-example-caption"><Info size={13} aria-hidden="true"/><span>单步示例，放入 <code>steps</code> 数组；引用的发送步骤和变量需提前声明。</span></figcaption></figure></div>
   </Card.Content></Card>}</Tabs.Panel>
   <Tabs.Panel id="messages">{active==='messages'&&<Card className="scenario-guide-card"><Card.Header className="scenario-guide-heading"><div><Card.Title><Send size={16}/>报文内容与变量绑定</Card.Title><Card.Description>先保留完整消息体结构，再通过 <code>bindings</code> 填入变量。</Card.Description></div><Label className="scenario-guide-selector">消息类型<Select variant="secondary" aria-label="常用报文示例" value={messageType} onValueChange={setMessageType}>{messageExamples.map(step=>{const type=(step.message as {type:string}).type;return <SelectOption key={type} value={type}>{messageLabels[type]}</SelectOption>;})}</Select></Label></Card.Header><Card.Content>
    <p className="scenario-guide-description"><code>type: "send"</code> 是发送动作，<code>message.type</code> 是消息种类。协议头、校验和转义由编码器生成。</p>
    <div className="scenario-guide-columns"><dl className="scenario-guide-facts">
     <div><dt><Chip size="sm" variant="soft" color="accent"><Settings2 size={13} aria-hidden="true"/><Chip.Label>读取终端配置</Chip.Label></Chip></dt><dd><code>terminal.registration</code>、<code>terminal.imei</code>、<code>terminal.softwareVersion</code>、<code>terminal.position</code> 等为预置变量。旧版 IMEI / 软件版本为 <code>null</code>。</dd></div>
     <div><dt><Chip size="sm" variant="soft" color="success"><KeyRound size={13} aria-hidden="true"/><Chip.Label>提取鉴权码</Chip.Label></Chip></dt><dd>先发送注册，用 <code>extract</code> 从注册应答的 <code>/body/data/authenticationCode</code> 提取到 <code>authCode</code>。</dd></div>
     <div><dt><Chip size="sm" variant="soft" color="accent"><Link2 size={13} aria-hidden="true"/><Chip.Label>绑定发送字段</Chip.Label></Chip></dt><dd><code>{'{"/data/authenticationCode":"authCode"}'}</code> 将变量写入已有字段；<code>{'{"/data":"position"}'}</code> 可替换整个 <code>data</code>。目标路径不能重叠。</dd></div>
     <div><dt><Chip size="sm" variant="soft" color="warning"><Layers3 size={13} aria-hidden="true"/><Chip.Label>变量作用域</Chip.Label></Chip></dt><dd><code>loop</code> / <code>periodic</code> 继承父级变量快照，子级提取值不回写父级；独立周期块不共享新提取的变量，请求也须在可见作用域中。</dd></div>
     <div><dt><Chip size="sm" variant="soft" color="default"><Ruler size={13} aria-hidden="true"/><Chip.Label>字段单位</Chip.Label></Chip></dt><dd>JSON 经纬度为度 × 10⁶，南纬 / 西经由 <code>status</code> 位 2 / 3 表示；速度为 0.1 km/h。模板表单自动转换经纬度。</dd></div>
    </dl><div><CodeEditor label="常用报文发送示例" value={JSON.stringify(messageExample,null,2)} readOnly rows={18}/>{messageType==='batchLocation'&&<InlineAlert status="warning" className="scenario-guide-tip" title="批量位置的版本限制">0x0704 仅支持 2013 / 2019，请按终端协议版本分配场景。</InlineAlert>}</div></div>
   </Card.Content></Card>}</Tabs.Panel>
   <Tabs.Panel id="rules">{active==='rules'&&<div className="scenario-guide-rules">
    <Card className="scenario-guide-card"><Card.Header><Card.Title><Repeat2 size={16}/>执行顺序与持续运行</Card.Title></Card.Header><Card.Content><ul className="scenario-guide-notes"><li>根步骤只执行一次。持续发送需显式使用 <code>periodic</code>；持续运行项目不会反复执行整份场景。</li><li>时长使用字符串，支持 <code>ms</code> / <code>s</code> / <code>m</code> / <code>h</code>；<code>wait</code> / <code>periodic</code> 的时长必须大于零。</li></ul></Card.Content></Card>
    <Card className="scenario-guide-card"><Card.Header><Card.Title><CheckCircle2 size={16}/>发送与结果判断</Card.Title></Card.Header><Card.Content><ul className="scenario-guide-notes"><li><code>send</code> 提交成功不代表服务端接受，需结合 <code>wait</code> / <code>assert</code> 和最终请求结果判断。</li><li><code>recordAndContinue</code> 保留失败结果并继续执行，不会把失败变成成功。</li><li>基础格式提示用于辅助编辑；Rust 在保存和预检时校验完整消息体、变量及版本。保存配置和预检均不发送业务报文。</li></ul></Card.Content></Card>
    <Card className="scenario-guide-card"><Card.Header><Card.Title><RefreshCw size={16}/>重连与恢复</Card.Title></Card.Header><Card.Content><ul className="scenario-guide-notes"><li>重连不会重放旧的注册、提取及业务步骤。</li><li>需要自动恢复时，在项目“运行与恢复”中显式配置独立可执行的恢复场景。</li></ul></Card.Content></Card>
    <Card className="scenario-guide-card"><Card.Header><Card.Title><RadioTower size={16}/>协议版本与生成数据</Card.Title></Card.Header><Card.Content><ul className="scenario-guide-notes"><li>普通位置上报支持三版；批量位置 <code>0x0704</code> 仅支持 2013 / 2019。原始 Hex 不会随终端版本或号码自动调整。</li><li>模板使用固定起始坐标、零位移。位置时间由执行时的时间源决定；固定时间和随机种子在项目“连接与生成”中配置。</li></ul></Card.Content></Card>
   </div>}</Tabs.Panel>
  </Tabs>
 </div>;
}

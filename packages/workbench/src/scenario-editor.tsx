import {InlineAlert} from './inline-alert';
import {ViewStateScope,useViewState,useViewRef} from './view-state';
import {createContext,useCallback,useContext,useEffect,useId,useLayoutEffect,useMemo,useRef,useState} from 'react';
import type {ComponentProps,CSSProperties,ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {TextField} from '@heroui/react/textfield';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {Dropdown} from '@heroui/react/dropdown';
import {Header} from '@heroui/react/header';
import {ToggleButton} from '@heroui/react/toggle-button';
import {ToggleButtonGroup} from '@heroui/react/toggle-button-group';
import {ArrowDown,ArrowUp,Braces,ChevronDown,ChevronUp,Columns2,Copy,CornerDownRight,GripVertical,Layers3,Link2,Plus,Redo2,RotateCcw,Rows2,Settings2,Trash2,Undo2,Variable} from 'lucide-react';
import {ScenarioStepIcon as StepIcon} from './scenario-step-icon';
import {Button,Checkbox,Details,Input,Label,Select,SelectOption} from './ui';
import {CodeEditor} from './code-editor';
import {ProjectToolTabs} from './project-tool-tabs';
import {useScenarioStepDrag} from './use-scenario-step-drag';
import {EditorPaneResize} from './editor-pane-resize';
import {stepDefinitions} from './scenario-authoring';
import registrationScene from '../../../examples/scenarios/register-location.json';
import batchScene from '../../../examples/scenarios/batch-location-normal.json';
import {addScenarioStep,deleteScenarioStep,duplicateScenarioStep,moveScenarioStep,nodeAt,nodeText,patchScenario,patchScenarioBindings,patchScenarioMessage,patchScenarioValue,pathKey,readVisualScenario,renameScenarioStep,scenarioStepLabel,scenarioStepSummary,scenarioStepTitle,stringAt,visibleScenarioRequests,type JsonPath,type VisualScenario,type VisualStep} from './scenario-visual-model';
import './scenario-editor.css';

const modes=[['visual','可视化编排'],['json','JSON 源码']] as const;
const states=['prepared','connecting','endpointReady','registering','registered','authenticating','online','waitingReconnect','stopped','failed'];
const stateNames=['已准备','连接中','连接已建立','注册中','已注册','鉴权中','在线','等待重连','已停止','失败'];
const labels:Record<string,string>={message:'发送报文',bindings:'变量绑定',request:'关联请求',timeout:'等待超时',path:'应答字段路径',variable:'变量名',equals:'期望值',duration:'等待时长',count:'重复次数 / 点数',interval:'执行周期',onFailure:'失败处理',resumeAfterReconnect:'重连后继续执行',config:'位置生成配置',hex:'原始 Hex',response:'请求关联信息',base:'起始位置',latitude:'纬度（度 × 10⁶）',longitude:'经度（度 × 10⁶）',status:'状态位',alarm:'报警位',altitude:'海拔（米）',speed:'速度（0.1 km/h）',direction:'方向（度）',time:'位置时间',year:'年',month:'月',day:'日',hour:'时',minute:'分',second:'秒',extras:'位置附加项',latitudeStep:'纬度步长（10⁻⁶ 度）',longitudeStep:'经度步长（10⁻⁶ 度）',secondsStep:'时间步长（秒）',jitter:'坐标抖动范围',batchKind:'批量类型',extraSets:'轮换附加项',maxBodyBytes:'消息体预算（字节）',data:'消息体参数',provinceId:'省域 ID',cityId:'市县域 ID',manufacturer:'制造商 ID（Hex）',terminalModel:'终端型号（Hex）',terminalId:'终端 ID（Hex）',plateColor:'车牌颜色',vehicleIdentification:'车辆标识',authenticationCode:'鉴权码',imei:'IMEI',softwareVersion:'软件版本',kind:'批量类型',records:'位置记录',messageId:'消息 ID',serialNumber:'消息流水号',value:'值',id:'标识'};
const defaults:Record<string,unknown>={bindings:{},response:{messageId:2,serialNumber:1},onFailure:'recordAndContinue',resumeAfterReconnect:false,count:1,batchKind:'normal',latitudeStep:0,longitudeStep:0,secondsStep:1,jitter:0,extraSets:[],maxBodyBytes:4194304};
const scalarDefaults:Record<string,string>={string:'""',number:'0',boolean:'false',null:'null',object:'{}',array:'[]'};
const typeLabels:Record<string,string>={string:'文本',number:'数字',boolean:'布尔',null:'空值',object:'对象',array:'数组'};
function sends(steps:Record<string,unknown>[]):Record<string,unknown>[] {return steps.flatMap(step=>[...(step.type==='send'?[step]:[]),...sends((step.steps??[]) as typeof steps)]);}
const messages=[...sends(registrationScene.steps),...sends(batchScene.steps)].filter((step,index,all)=>all.findIndex(other=>(other.message as {type:string}).type===(step.message as {type:string}).type)===index);
const messageNames:Record<string,string>={registration:'0x0100 · 终端注册',authentication:'0x0102 · 终端鉴权',heartbeat:'0x0002 · 终端心跳',position:'0x0200 · 位置上报',batchLocation:'0x0704 · 批量位置（2013 / 2019）'};
const stepGroups=[['连接与发送',['connect','disconnect','send','rawSend']],['等待与校验',['delay','wait','waitState','assert']],['变量与数据',['extract','generateLocation']],['循环与调度',['loop','periodic']]] as const;
type MessageLayout='stacked'|'split';
type ComparisonKind='message'|'bindings'|'value';
interface MessageView {layout:MessageLayout;width:number|undefined;setLayout:(value:MessageLayout)=>void;setWidth:(value:number)=>void}
interface PendingField {problem:string;inline:boolean}
interface Editing {text:string;scene:VisualScenario;readOnly:boolean;compact:boolean;messageView:MessageView;bindingsView:MessageView;patch:(path:JsonPath,raw:string|undefined)=>void;syncFragment:(kind:ComparisonKind,path:JsonPath,raw:string)=>void;pending:(key:string,problem:string|undefined,inline?:boolean)=>void}
const EditingContext=createContext<Editing>(null!);
const useEditing=()=>useContext(EditingContext);

/** Incomplete numeric/ID input stays visible; it cannot disappear on mode/step changes. */
function DraftInput({label,caption,value,commit,validate,inputMode,hint,placeholder}:{label:string;caption?:ReactNode;value:string;commit:(value:string)=>void;validate?:(value:string)=>string|undefined;inputMode?:'text'|'numeric'|'decimal';hint?:string;placeholder?:string}){
 const {pending,readOnly}=useEditing();const pendingKey=useId();const key=`field:${label}`;const [draft,setDraft]=useViewState(key,value),[error,setError]=useViewState(`${key}:error`,'');const committed=useViewRef(`${key}:committed`,value);
 useEffect(()=>{if(committed.current!==value){committed.current=value;setDraft(value);setError('');pending(pendingKey,undefined);}else pending(pendingKey,error||undefined);},[value,pendingKey,pending]);
 useEffect(()=>()=>pending(pendingKey,undefined),[pendingKey,pending]);
 return <TextField fullWidth isReadOnly={readOnly} isInvalid={Boolean(error)} value={draft} onChange={next=>{
  setDraft(next);let problem=validate?.(next);if(!problem)try{commit(next);}catch(error){problem=error instanceof Error?error.message:String(error);}
  setError(problem??'');pending(pendingKey,problem);
 }}><Label>{caption??label}{caption&&<span className="sr-only"> {label}</span>}</Label><Input inputMode={inputMode??'text'} aria-label={label} placeholder={placeholder}/>{(error||hint)&&<small className={error?'failure':'hint'}>{error||hint}</small>}</TextField>;
}
function EnumField({path,label,values,names}:{path:JsonPath;label:string;values:readonly string[];names?:readonly string[]}){
 const {scene,patch,readOnly}=useEditing(),current=stringAt(scene.root,path);
 return <Label>{label}<Select aria-label={label} value={current} disabled={readOnly} onValueChange={value=>patch(path,JSON.stringify(value))}>
  {!values.includes(current)&&<SelectOption value={current}>{current||'请选择'}{current?' · 当前值':''}</SelectOption>}
  {values.map((value,i)=><SelectOption key={value} value={value}>{names?.[i]??value}</SelectOption>)}
 </Select></Label>;
}
function AddProperty({path,existing}:{path:JsonPath;existing:readonly string[]}){
 const {patch}=useEditing();const [name,setName]=useViewState('addName',''),[type,setType]=useViewState('addType','string');
 const bindings=path.at(-1)==='bindings';
 return <div className={`scenario-add-property${bindings?' scenario-binding-add':''}`}>{bindings&&<span className="scenario-binding-add-title"><Plus size={13}/>添加绑定</span>}<Input aria-label={`${path.join('.')} 新字段名`} placeholder={bindings?'/data/字段 · 目标路径':'新字段 / 变量名'} value={name} onChange={event=>setName(event.target.value)}/><Select aria-label={`${path.join('.')} 新字段类型`} value={type} onValueChange={setType}>{Object.keys(scalarDefaults).map(key=><SelectOption key={key} value={key}>{typeLabels[key]}</SelectOption>)}</Select><Button tone={bindings?'accent':undefined} isDisabled={!name||existing.includes(name)} onPress={()=>{patch([...path,name],scalarDefaults[type]);setName('');}}><Plus size={13}/>添加</Button></div>;
}
function JsonFragment({path,label,fill=false,autoSync,onSyncPending}:{path:JsonPath;label:string;fill?:boolean;autoSync:ComparisonKind;onSyncPending:(pending:boolean)=>void}){
 const {text,scene,syncFragment,readOnly,pending}=useEditing(),raw=nodeText(text,nodeAt(scene.root,path));const pendingKey=useId();const key=`fragment:${pathKey(path)}`;const [draft,setDraft]=useViewState(key,raw),[error,setError]=useState('');const committed=useViewRef(`${key}:committed`,raw),latest=useRef({syncFragment,path});latest.current={syncFragment,path};
 const syncLabel=autoSync==='value'?label:autoSync==='bindings'?'变量绑定':'报文',restoreLabel=`还原${syncLabel} JSON`;
 const incoming=committed.current!==raw;
 useEffect(()=>{if(committed.current!==raw){committed.current=raw;setDraft(raw);setError('');pending(pendingKey,undefined);return;}pending(pendingKey,draft!==raw?`${syncLabel} JSON 尚未同步到表单`:undefined,true);},[raw,pendingKey,pending]);useEffect(()=>()=>pending(pendingKey,undefined),[pendingKey,pending]);
 // Commit valid input before paint. Normal typing must not briefly disable the
 // form, toolbar and save action for every key; only invalid drafts block them.
 useLayoutEffect(()=>{
  if(incoming||draft===raw||readOnly){pending(pendingKey,undefined);onSyncPending(false);return;}
  try{latest.current.syncFragment(autoSync,latest.current.path,draft);setError('');pending(pendingKey,undefined);onSyncPending(false);}catch(error){const problem=error instanceof Error?error.message:String(error);setError(problem);pending(pendingKey,problem,true);onSyncPending(true);}
 },[autoSync,readOnly,incoming,draft,raw,onSyncPending,pending,pendingKey]);
 const restore=()=>{setDraft(raw);setError('');pending(pendingKey,undefined,true);onSyncPending(false);};
 return <div className={`scenario-fragment${fill?' is-fill':''}`}>
  {!readOnly&&<div className="scenario-message-sync" role="status"><span className={error?'warning':'success'} title={error||'已同步到表单'}>{error||'已同步到表单'}</span><Button className={`scenario-message-reset${draft===raw?' is-placeholder':''}`} variant="ghost" tone="warning" isIconOnly aria-label={restoreLabel} title={restoreLabel} aria-hidden={draft===raw||undefined} isDisabled={draft===raw} onPress={restore}><RotateCcw size={14}/></Button></div>}
  <CodeEditor fill={fill} label={`${label} JSON`} value={draft} readOnly={readOnly} onChange={value=>{setDraft(value);setError('');}} rows={8}/>
 </div>;
}
function ValueForm(props:ComponentProps<typeof ValueFormContent>){return <ViewStateScope name={`value:${pathKey(props.path)}`}><ValueFormRoot {...props}/></ViewStateScope>;}
function ValueFormRoot(props:ComponentProps<typeof ValueFormContent>){
 const {scene}=useEditing(),node=nodeAt(scene.root,props.path),complex=node?.type==='object'||node?.type==='array',canCompare=props.showJsonEditor!==false;
 // Write this transition to the view store so a scalar intermediate value can
 // still be repaired through JSON after a full-screen or step remount.
 const [visited,setVisited]=useViewState('comparisonVisited',false);
 useEffect(()=>{if(canCompare&&complex&&!visited)setVisited(true);},[canCompare,complex,visited,setVisited]);
 return canCompare&&(complex||visited)?<ValueComparison {...props}/>:<ValueFormContent {...props}/>;
}
function ValueComparison(props:ComponentProps<typeof ValueFormContent>){
 const [layout,setLayout]=useViewState<MessageLayout>('layout','stacked'),[width,setWidth]=useViewState<number|undefined>('width',undefined),[jsonPending,setJsonPending]=useState(false);
 return <ComparisonPane kind="value" path={props.path} title={props.label} sourceTitle={`${props.label} JSON`} sourceLabel={props.label} formLabel={`${props.label}动态表单`} resizeLabel={`${props.label}表单与 JSON 宽度`} view={{layout,setLayout,width,setWidth}} jsonPending={jsonPending} onSyncPending={setJsonPending} description={props.description} hint="包含此配置及所有子字段。有效 JSON 自动同步到表单；输入未完成时保留最后有效表单，可继续修正或还原。"><ValueFormContent {...props} showHeading={false} showJsonEditor={false}/></ComparisonPane>;
}
function ValueFormContent({path,label,removable=false,typed=false,depth=0,showHeading=true}:{path:JsonPath;label:string;removable?:boolean;typed?:boolean;depth?:number;showHeading?:boolean;showJsonEditor?:boolean;description?:string}){
 const {text,scene,patch,readOnly}=useEditing(),node=nodeAt(scene.root,path),raw=nodeText(text,node);if(!node)return null;
 const caption=showHeading&&<div className="scenario-value-heading"><strong>{label}</strong>{!readOnly&&removable&&<Button variant="ghost" tone="danger" isIconOnly aria-label={`移除 ${label}`} onPress={()=>patch(path,undefined)}><Trash2 size={12}/></Button>}</div>;
 if(depth>8)return <p className="hint">{label}嵌套较深，请在此配置的完整 JSON 中编辑。</p>;
 if(node.type==='object'){
  const keys=(node.children??[]).map(property=>String(property.children?.[0].value));
  const config=path.at(-1)==='config',optional=config?['count','batchKind','latitudeStep','longitudeStep','secondsStep','jitter','extraSets','maxBodyBytes']:[];
  return <section className="scenario-object-form">{caption}<div className="scenario-fields">{keys.map(key=><ValueForm key={key} path={[...path,key]} label={Object.hasOwn(labels,key)?labels[key]:key} depth={depth+1} removable={typed||path.at(-1)==='bindings'} typed={typed} showJsonEditor={false}/>)}</div>
   {!readOnly&&<>{optional.filter(key=>!keys.includes(key)).length>0&&<div className="scenario-optional-fields">{optional.filter(key=>!keys.includes(key)).map(key=><Button key={key} onPress={()=>patch([...path,key],JSON.stringify(defaults[key]))}><Plus size={12}/>{labels[key]}</Button>)}</div>}<AddProperty path={path} existing={keys}/></>}
  </section>;
 }
 if(node.type==='array')return <section className="scenario-object-form">{caption}<div className="scenario-array-items">{(node.children??[]).map((_,i)=><ValueForm key={i} path={[...path,i]} label={`${label} ${i+1}`} removable={!readOnly} typed depth={depth+1} showJsonEditor={false}/>)}</div>{!readOnly&&<Button onPress={()=>{
  const children=node.children??[];const position=messages.find(step=>(step.message as {type:string}).type==='position')!.message as {data:unknown};
  const next=path.at(-1)==='extras'?JSON.stringify({id:49,value:'0C'}):path.at(-1)==='records'?JSON.stringify(position.data):children.length?nodeText(text,children.at(-1)):'{}';
  patch([...path,children.length],next);
 }}><Plus size={13}/>添加{label}</Button>}</section>;
 const options=path.at(-1)==='batchKind'||path.at(-1)==='kind',binding=path.at(-2)==='bindings';
 const typeControl=typed&&<Select aria-label={`${label} 值类型`} value={node.type} disabled={readOnly} onValueChange={type=>patch(path,scalarDefaults[type])}>{Object.keys(scalarDefaults).map(type=><SelectOption key={type} value={type}>{typeLabels[type]}</SelectOption>)}</Select>;
 const remove=!readOnly&&removable&&<Button variant="ghost" tone="danger" isIconOnly aria-label={`移除 ${label}`} title={`移除 ${label}`} onPress={()=>patch(path,undefined)}><Trash2 size={13}/></Button>;
 const editor=node.type==='boolean'?<Checkbox label={label} checked={Boolean(node.value)} disabled={readOnly} onChange={value=>patch(path,String(value))}>{label}</Checkbox>:options?<EnumField path={path} label={label} values={['normal','blindArea']} names={['正常批量','盲区补报']}/>:node.type==='null'?<Label>{binding?'来源变量':label}<Select aria-label={`${label} 空值类型`} value="null" disabled={readOnly} onValueChange={type=>patch(path,scalarDefaults[type])}>{['null','string','number','object','array'].map(type=><SelectOption key={type} value={type}>{typeLabels[type]}</SelectOption>)}</Select></Label>:<DraftInput label={label} caption={binding?'来源变量':undefined} value={node.type==='string'?String(node.value):raw} inputMode={node.type==='number'?'decimal':'text'} validate={node.type==='number'?value=>/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(value)?undefined:'请输入完整的 JSON 数字。':undefined} commit={value=>patch(path,node.type==='string'?JSON.stringify(value):value)}/>;
 if(binding)return <Card variant="secondary" className="scenario-binding-item"><Card.Header className="scenario-binding-heading"><span className="scenario-binding-path" title={label}><Link2 size={14}/><code>{label.startsWith('/data/')?<><span>/data/</span>{label.slice(6)}</>:label}</code></span>{remove}</Card.Header><Card.Content className="scenario-binding-controls">{typeControl&&<Label>值类型{typeControl}</Label>}{editor}</Card.Content></Card>;
 return <div className="scenario-scalar">{typed&&<div className="scenario-value-type">{typeControl}{remove}</div>}{editor}</div>;
}
function ComparisonForm(props:{kind:'message'|'bindings';path:JsonPath;jsonPending:boolean;onSyncPending:(pending:boolean)=>void}){
 // Retain the former object/JSON view scope so existing binding drafts survive.
 return props.kind==='bindings'?<ViewStateScope name={`value:${pathKey(props.path)}`}><ComparisonFormContent {...props}/></ViewStateScope>:<ComparisonFormContent {...props}/>;
}
function ComparisonFormContent({kind,path,jsonPending,onSyncPending}:{kind:'message'|'bindings';path:JsonPath;jsonPending:boolean;onSyncPending:(pending:boolean)=>void}){
 const {scene,messageView,bindingsView}=useEditing(),isMessage=kind==='message';
 return <ComparisonPane kind={kind} path={path} title={isMessage?'报文内容':'变量绑定'} sourceTitle={isMessage?'完整报文 JSON':'变量绑定 JSON'} sourceLabel={isMessage?'发送报文':'变量绑定'} formLabel={isMessage?'消息体动态表单':'变量绑定动态表单'} resizeLabel={`${isMessage?'报文':'变量绑定'}表单与 JSON 宽度`} view={isMessage?messageView:bindingsView} jsonPending={jsonPending} onSyncPending={onSyncPending} hint={isMessage?'包含当前报文类型及消息体；有效 JSON 会自动同步到表单。输入未完成时暂不可编辑表单，可继续修正或还原报文 JSON。':'键为消息体目标路径（如 /data/imei），值为变量名。有效 JSON 自动同步到表单；输入未完成时可继续修正或还原变量绑定 JSON。'}>
  {!isMessage?<ValueFormContent path={path} label="绑定项" typed showJsonEditor={false}/>:nodeAt(scene.root,[...path,'data'])?<ValueForm path={[...path,'data']} label="消息体参数" showJsonEditor={false}/>:<p className="hint">此报文没有消息体参数，可直接查看或编辑完整报文 JSON。</p>}
 </ComparisonPane>;
}
function ComparisonPane({kind,path,title,sourceTitle,sourceLabel,formLabel,resizeLabel,view,jsonPending,onSyncPending,hint,description,children}:{kind:ComparisonKind;path:JsonPath;title:string;sourceTitle:string;sourceLabel:string;formLabel:string;resizeLabel:string;view:MessageView;jsonPending:boolean;onSyncPending:(pending:boolean)=>void;hint:string;description?:string;children:ReactNode}){
 const root=useRef<HTMLElement>(null),sourceId=useId(),detailsTitle=`直接编辑${sourceTitle}`;
 const [width,setWidth]=useState(0),[expanded,setExpanded]=useViewState(`details:${detailsTitle}`,false),[visited,setVisited]=useViewState(kind==='message'?'messageJsonVisited':kind==='bindings'?'bindingsJsonVisited':'valueJsonVisited',false);
 useLayoutEffect(()=>{const node=root.current;if(!node)return;const style=getComputedStyle(node);setWidth(Math.round(node.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)));const observer=new ResizeObserver(entries=>setWidth(Math.round(entries[0].contentRect.width)));observer.observe(node);return()=>observer.disconnect();},[]);
 const split=view.layout==='split'&&width>=680,open=split||expanded;
 useEffect(()=>{if(open&&!visited)setVisited(true);if(split&&!expanded)setExpanded(true);},[open,visited,setVisited,split,expanded,setExpanded]);
 const maxWidth=Math.max(240,width-324),formWidth=Math.max(240,Math.min(maxWidth,view.width??Math.floor((width-4)/2)));
 return <section ref={root} className={`scenario-message-form${kind==='bindings'?' scenario-bindings-form':kind==='value'?' scenario-value-comparison':''}${split?' is-split':''}`} aria-label={title} style={{'--message-form-width':`${formWidth}px`} as CSSProperties}>
  <header className="scenario-message-toolbar"><strong>{title}</strong><ToggleButtonGroup size="sm" selectionMode="single" disallowEmptySelection selectedKeys={[view.layout]} onSelectionChange={keys=>{const next=Array.from(keys)[0];if(next==='stacked'||next==='split')view.setLayout(next);}} aria-label={`${title}布局`}><ToggleButton id="stacked" aria-label="上下布局"><Rows2 size={14}/>上下布局</ToggleButton><ToggleButton id="split" aria-label="左右对照"><Columns2 size={14}/>左右对照</ToggleButton></ToggleButtonGroup></header>
  {description&&<p className="scenario-comparison-description hint">{description}</p>}
  {view.layout==='split'&&!split&&width>0&&<p className="scenario-message-narrow hint">当前区域较窄，暂用上下布局；加宽后恢复左右对照。</p>}
  <div className="scenario-message-body">
   <div className="scenario-message-fields" aria-label={formLabel} aria-disabled={jsonPending} inert={jsonPending||undefined}>{children}</div>
   {split&&<EditorPaneResize label={resizeLabel} value={formWidth} onChange={view.setWidth} min={240} max={maxWidth} initial={Math.floor((width-4)/2)}/>}
   <section className="scenario-message-source" aria-label={`${sourceTitle} 编辑`}>
    <header className="scenario-message-source-heading">{split?<strong><Braces size={14}/>{sourceTitle}</strong>:<Button variant="ghost" aria-expanded={open} aria-controls={sourceId} onPress={()=>setExpanded(value=>!value)}>{open?<ChevronUp size={14}/>:<ChevronDown size={14}/>} {detailsTitle}</Button>}</header>
    <div id={sourceId} className="scenario-message-source-body" hidden={!open}>
     <p className="hint">{hint}</p>
     {(visited||open)&&<ViewStateScope name={`details:${detailsTitle}`}><JsonFragment path={path} label={sourceLabel} fill={split} autoSync={kind} onSyncPending={onSyncPending}/></ViewStateScope>}
    </div>
   </section>
  </div>
 </section>;
}

function ScenarioSettings({settingsContent}:{settingsContent?:ReactNode}){
 const {scene,patch,readOnly,compact}=useEditing();
 const variablesHint='变量名不能覆盖 terminal. / generation. 内置变量。设置数字、文本等值时请保留正确类型。';
 const name=<DraftInput label="场景显示名称" value={stringAt(scene.root,['name'])} commit={name=>patch(['name'],JSON.stringify(name))}/>;
 return <div className="scenario-settings-form">
  <Card className="scenario-parameter-panel scenario-settings-card" role="region" aria-label="场景基本信息">
   <Card.Header className="scenario-settings-heading"><Card.Title className="scenario-settings-title"><Settings2 size={15}/>场景设置</Card.Title><Chip size="sm" variant="soft" color="accent">格式版本 1</Chip></Card.Header>
   <Card.Content className="scenario-settings-content">
    {settingsContent}
    {compact&&settingsContent!==undefined?<Details className="scenario-settings-name" summary="场景文件名称（高级）">{name}<p className="hint">这是 JSON 内的 name，用于场景文件及执行记录；资源名称用于场景库和项目选择。修改其中一个不会自动替换另一个。</p></Details>:name}
    <p className="hint scenario-settings-note">连接地址、TCP / UDP 和终端号码取自终端配置。左侧步骤按顺序执行；周期块独立运行。</p>
   </Card.Content>
  </Card>
  {nodeAt(scene.root,['variables'])?<ValueForm path={['variables']} label="初始变量" typed description={variablesHint}/>:<Card className="scenario-parameter-panel scenario-settings-card" role="region" aria-label="初始变量">
   <Card.Header className="scenario-settings-heading"><Card.Title className="scenario-settings-title"><Variable size={15}/>初始变量</Card.Title><Chip size="sm" variant="soft">可选</Chip></Card.Header>
   <Card.Content className="scenario-settings-content"><p className="hint">{readOnly?'此场景未配置初始变量。':'可为后续步骤预设变量；不需要时可保持未配置。'}</p>{!readOnly&&<Button variant="secondary" tone="accent" onPress={()=>patch(['variables'],'{}')}><Plus size={13}/>配置初始变量</Button>}<p className="hint scenario-settings-note">{variablesHint}</p></Card.Content>
  </Card>}
 </div>;
}

function StepForm({step,rename}:{step:VisualStep;rename:(id:string)=>void}){
 const {scene,patch,readOnly,compact}=useEditing(),definition=stepDefinitions.find(item=>item.type===step.type);
 const [messagePending,setMessagePending]=useState(false),[bindingsPending,setBindingsPending]=useState(false);
 const fieldPath=(key:string)=>[...step.path,key];
 const available=visibleScenarioRequests(scene,step.path),currentRequest=stringAt(scene.root,fieldPath('request'));
 const messagePath=fieldPath('message'),messageType=stringAt(scene.root,[...messagePath,'type']);
 const hasMessage=definition?.fields.some(field=>field.key==='message')&&nodeAt(scene.root,messagePath);
 const fields=definition?.fields.filter(field=>field.kind!=='steps')??[];
 const compared=(field:(typeof fields)[number])=>field.kind==='object'||field.kind==='json';
 const parameters=fields.filter(field=>!compared(field)),comparisons=fields.filter(compared);
 const renderField=(field:(typeof fields)[number])=>{
  const path=fieldPath(field.key),node=nodeAt(scene.root,path),label=labels[field.key]??field.key;
  if(!node&&field.optional)return !readOnly?<section key={field.key} className={compared(field)?'scenario-parameter-panel scenario-optional-panel':'scenario-parameter-field'}><Button onPress={()=>patch(path,JSON.stringify(defaults[field.key]??{}))}><Plus size={13}/>配置{label}</Button></section>:null;
  if(!node)return <InlineAlert key={field.key} status="warning" title={`缺少${label}`} actions={!readOnly&&<Button tone="warning" onPress={()=>patch(path,JSON.stringify(definition!.example[field.key]??''))}>补充字段</Button>}/>;
  if(field.key==='message')return <ComparisonForm key={field.key} kind="message" path={path} jsonPending={messagePending} onSyncPending={setMessagePending}/>;
  if(field.key==='bindings')return <ComparisonForm key={field.key} kind="bindings" path={path} jsonPending={bindingsPending} onSyncPending={setBindingsPending}/>;
  const complex=node.type==='object'||node.type==='array';
  const control=field.key==='request'?<EnumField path={path} label={label} values={available} names={available.map(id=>{const request=scene.steps.find(item=>item.id===id),name=request?scenarioStepLabel(request):id;return id===currentRequest?name:`${name} · 先前发送`;})}/>:field.key==='onFailure'?<EnumField path={path} label={label} values={['recordAndContinue','stopTerminal']} names={['记录失败，继续下一周期','停止当前终端']}/>:field.key==='state'?<EnumField path={path} label="目标终端状态" values={states} names={stateNames}/>:<ValueForm path={path} label={label} typed={field.key==='equals'} description={compared(field)?field.description:undefined}/>;
  return <section key={field.key} className={compared(field)?`scenario-compared-field${complex?'':' scenario-parameter-panel'}`:'scenario-parameter-field'}>{control}{!complex&&<p className="hint">{field.key==='request'?`仅列出当前作用域中先前发送的步骤。${!available.length?'请先添加发送步骤。':''}`:field.description}</p>}</section>;
 };

 return <>
  <section className="scenario-step-overview" aria-label="步骤基本信息">
  <div className="scenario-form-heading"><div><h3>{scenarioStepTitle(step)}</h3><code>{step.id}</code></div><Chip size="sm" variant="soft" color={step.type==='periodic'||step.type==='loop'?'warning':'accent'}>{step.type}</Chip></div>
  <p className="hint">{definition?.description??'此步骤的字段会原样保留，请切换 JSON 源码编辑。'}</p>
  <div className="scenario-fields scenario-step-basics">
   <DraftInput label="显示别名（可选）" value={step.alias} commit={alias=>patch(fieldPath('alias'),alias===''?undefined:JSON.stringify(alias))} placeholder="如：注册前等待 5 秒" hint="优先显示在步骤列表，可用中文；留空使用默认步骤名。"/>
   {!compact&&<DraftInput label="步骤 ID" value={step.id} commit={rename} validate={id=>/^[A-Za-z0-9_.-]{1,128}$/.test(id)?undefined:'请输入唯一的字母、数字、点、下划线或短横线。'} hint="请求引用使用此 ID；修改后会同步更新引用。"/>}
   {hasMessage&&<div className="scenario-message-type"><Label>报文类型<Select aria-label="报文类型" value={messageType} disabled={readOnly||messagePending} onValueChange={type=>{
    const template=messages.find(step=>(step.message as {type:string}).type===type)!;patch(messagePath,JSON.stringify(template.message,null,2));
   }}>{!Object.hasOwn(messageNames,messageType)&&<SelectOption value={messageType}>{messageType||'未指定类型'} · 自定义</SelectOption>}{Object.keys(messageNames).map(type=><SelectOption key={type} value={type}>{messageNames[type]}</SelectOption>)}</Select></Label><p className="hint">切换类型使用完整报文模板；已有变量绑定保留，请按新报文检查目标路径。0x0704 仅支持 2013 / 2019。</p></div>}
  </div>
  </section>
  <div className="scenario-step-fields">
   {parameters.length>0&&<section className="scenario-parameter-panel" aria-label="步骤参数配置"><header className="scenario-parameter-heading"><Settings2 size={14}/><strong>步骤参数</strong></header><div className="scenario-parameter-grid">{parameters.map(renderField)}</div></section>}
   {comparisons.map(renderField)}
  </div>
  {compact&&<Details className="scenario-advanced-panel" keepMounted summary={<span className="scenario-advanced-title"><Settings2 size={14}/>高级配置</span>}><div className="scenario-advanced-fields"><DraftInput label="步骤 ID" value={step.id} commit={rename} validate={id=>/^[A-Za-z0-9_.-]{1,128}$/.test(id)?undefined:'请输入唯一的字母、数字、点、下划线或短横线。'} hint="请求引用使用此 ID；修改后会同步更新引用。"/></div></Details>}
  {(step.type==='loop'||step.type==='periodic')&&<p className="hint">{compact?'通过步骤栏的“添加子步骤”加入内容，也可拖入现有步骤。':'子步骤在左侧缩进显示；选中本步骤后点击“添加步骤”，即可加入子步骤。也可把步骤拖到“放入子步骤”区域。'}</p>}
 </>;
}

function ScenarioEditorContent({value,onChange,label,filename,readOnly=false,onPendingChange,fill=false,compact:compactMode,settingsContent,defaultStep=false,headingStart,headingActions}:{value:string;fill?:boolean;compact?:boolean;onChange:(value:string)=>void;label:string;filename?:string;readOnly?:boolean;onPendingChange?:(pending:boolean)=>void;settingsContent?:ReactNode;defaultStep?:boolean;headingStart?:ReactNode;headingActions?:ReactNode}){
 const compact=compactMode??settingsContent!==undefined;
 const scene=useMemo(()=>readVisualScenario(value),[value]);
 const [mode,setMode]=useViewState<'visual'|'json'>('mode','visual'),[selected,setSelected]=useViewState<string|undefined>('step',()=>defaultStep&&scene.steps[0]?pathKey(scene.steps[0].path):undefined),[newType,setNewType]=useViewState('newType',()=>scene.steps.length?'send':'connect'),[error,setError]=useState(''),[epoch,setEpoch]=useViewState('epoch',0),[pendingFields,setPendingFields]=useState<Record<string,PendingField>>({});
 const [stepWidth,setStepWidth]=useViewState('stepWidth',240);
 const [messageLayout,setMessageLayout]=useViewState<MessageLayout>('messageLayout','stacked'),[messageWidth,setMessageWidth]=useViewState<number|undefined>('messageWidth',undefined);
 const [bindingsLayout,setBindingsLayout]=useViewState<MessageLayout>('bindingsLayout','stacked'),[bindingsWidth,setBindingsWidth]=useViewState<number|undefined>('bindingsWidth',undefined);
 const [deleting,setDeleting]=useState(false);
 const step=scene.steps.find(step=>pathKey(step.path)===selected),blocked=Object.keys(pendingFields).length>0;
 const pendingNotices=Object.values(pendingFields).filter(field=>!field.inline);
 const history=useViewRef<{past:string[];future:string[];last:string}>('history',{past:[],future:[],last:value});
 const [,refreshHistory]=useState(0);
 useEffect(()=>{if(history.current.last!==value)history.current={past:[],future:[],last:value};},[value]);
 const pending=useCallback((key:string,problem:string|undefined,inline=false)=>setPendingFields(previous=>{
  if(problem?previous[key]?.problem===problem&&previous[key]?.inline===inline:!previous[key])return previous;const next={...previous};if(problem)next[key]={problem,inline};else delete next[key];return next;
 }),[]);
 const pendingCallback=useRef(onPendingChange);pendingCallback.current=onPendingChange;
 useEffect(()=>{pendingCallback.current?.(blocked);},[blocked]);useEffect(()=>()=>pendingCallback.current?.(false),[]);
 const commit=(next:string)=>{if(readOnly||next===value)return;const h=history.current;h.past.push(value);while(h.past.length>20||h.past.length>1&&h.past.reduce((sum,item)=>sum+item.length,0)>2*1024*1024)h.past.shift();h.future=[];h.last=next;onChange(next);setDeleting(false);};
 const work=(action:()=>void)=>{if(readOnly)return;if(blocked){setError('请先完成当前参数，或还原未完成输入。');return;}try{action();setError('');}catch(error){setError(error instanceof Error?error.message:String(error));}};
 const patch=(path:JsonPath,raw:string|undefined)=>commit(patchScenario(value,path,raw));
 const select=(key:string|undefined)=>{if(blocked){setError('请先完成当前参数，或还原未完成输入，再切换步骤。');return;}setSelected(key);setDeleting(false);setError('');};
 const applyMove=(source:JsonPath,parent:JsonPath,index:number)=>work(()=>{const next=moveScenarioStep(value,source,parent,index);commit(next.text);setSelected(pathKey(next.path));});
 const drag=useScenarioStepDrag({text:value,disabled:readOnly||blocked||mode!=='visual'||Boolean(scene.issue),onMove:applyMove,onError:setError});
 const stepLabels=new Map(scene.steps.map(item=>[pathKey(item.path),scenarioStepLabel(item)]));
 const containers=[{key:pathKey(['steps']),path:['steps'] as JsonPath,title:'主流程末尾',description:'场景的最外层步骤',type:'root'},
  ...scene.steps.filter(item=>['loop','periodic'].includes(item.type)&&(!step||!(item.path.length>=step.path.length&&step.path.every((part,i)=>part===item.path[i])))).map(item=>({
   key:pathKey([...item.path,'steps']),path:[...item.path,'steps'],title:`${scenarioStepTitle(item)} · 子步骤末尾`,type:item.type,
   description:Array.from({length:item.path.length/2},(_,index)=>stepLabels.get(pathKey(item.path.slice(0,(index+1)*2)))).filter(Boolean).join(' / '),
  })),
 ].map(container=>({...container,atEnd:Boolean(step&&pathKey(step.parent)===container.key&&step.index===(nodeAt(scene.root,container.path)?.children?.length??0)-1)}));
 const add=(type=newType)=>work(()=>{
  const parent=step?['loop','periodic'].includes(step.type)?[...step.path,'steps']:step.parent:['steps'];
  const index=step&&!['loop','periodic'].includes(step.type)?step.index+1:nodeAt(scene.root,parent)?.children?.length??0;
  const next=addScenarioStep(value,parent,index,type),available=visibleScenarioRequests(readVisualScenario(next.text),next.path);
  if(['wait','extract','assert'].includes(type)&&available.length)next.text=patchScenario(next.text,[...next.path,'request'],JSON.stringify(available.at(-1)));
  commit(next.text);setSelected(pathKey(next.path));
 });
 const undo=(redo=false)=>work(()=>{const h=history.current,from=redo?h.future:h.past,to=redo?h.past:h.future,next=from.pop();if(next===undefined)return;to.push(value);h.last=next;onChange(next);setDeleting(false);refreshHistory(n=>n+1);});
 return <section ref={drag.rootRef} className={`scenario-editor ${compact?'scenario-editor-document':''} ${drag.source?'is-dragging':''}`} aria-label={`${label}场景编辑器`} style={{'--scenario-step-width':`${stepWidth}px`} as CSSProperties}>
  {drag.source&&createPortal(<div ref={drag.previewRef} className="scenario-drag-preview" role="status"><GripVertical size={16}/><div><strong>{drag.source.label}</strong><small>{drag.hint}</small></div></div>,drag.rootRef.current!.ownerDocument.body)}
  <ProjectToolTabs label={`${label}编辑方式`} tabs={modes} active={mode} headingStart={headingStart} onSelect={mode=>{if(blocked){setError('当前有未完成输入，请先修正或还原。');return;}setMode(mode);setError('');}} context={<div className="scenario-editor-actions">{readOnly?<Chip size="sm" variant="soft">固定引用 · 只读</Chip>:<><Button variant="ghost" isIconOnly aria-label="撤销场景编辑" isDisabled={!history.current.past.length||blocked} onPress={()=>undo()}><Undo2 size={14}/></Button><Button variant="ghost" isIconOnly aria-label="重做场景编辑" isDisabled={!history.current.future.length||blocked} onPress={()=>undo(true)}><Redo2 size={14}/></Button></>}{headingActions}</div>}>
   {error&&<InlineAlert status="warning" role="alert" className="scenario-editor-notice" title="场景编辑未完成">{error}</InlineAlert>}
   {pendingNotices.length>0&&<InlineAlert status="warning" role="alert" className="scenario-editor-notice" title={`有 ${pendingNotices.length} 项输入尚未完成，请先修正。`} actions={<Button tone="warning" onPress={()=>{setPendingFields({});setEpoch(value=>value+1);setError('');}}>还原未完成输入</Button>}>{pendingNotices[0].problem}</InlineAlert>}
   {mode==='json'?<CodeEditor fill={fill} label={label} filename={filename} readOnly={readOnly} value={value} onChange={commit} rows={24}/>:scene.issue?<div className="scenario-visual-unavailable"><Braces size={25}/><h3>暂时无法使用可视化编排</h3><p>{scene.issue}</p><Button className="primary" onPress={()=>setMode('json')}>打开 JSON 源码</Button><p className="hint">场景原文已保留。修正后可以切回可视化。</p></div>:<EditingContext.Provider value={{text:value,scene,readOnly,compact,messageView:{layout:messageLayout,width:messageWidth,setLayout:setMessageLayout,setWidth:setMessageWidth},bindingsView:{layout:bindingsLayout,width:bindingsWidth,setLayout:setBindingsLayout,setWidth:setBindingsWidth},patch,syncFragment:(kind,path,raw)=>commit((kind==='message'?patchScenarioMessage:kind==='bindings'?patchScenarioBindings:patchScenarioValue)(value,path,raw)),pending}}><ViewStateScope name={`step:${selected??'settings'}:${epoch}`}>
    <div className="scenario-builder-layout"><aside className="scenario-step-sidebar" aria-label="场景步骤编排">
     <div className="scenario-step-list-heading"><strong><Layers3 size={15}/>执行步骤 <span className="muted">{scene.steps.length}</span></strong>{!compact&&<Chip size="sm" variant="soft" color="accent">{scene.steps.length} 步</Chip>}{compact&&!readOnly&&<Dropdown><Button variant="ghost" isIconOnly aria-label={step&&['loop','periodic'].includes(step.type)?'添加子步骤':step?'在此步骤后添加':'添加步骤'} title={step&&['loop','periodic'].includes(step.type)?'添加子步骤':step?'在此步骤后添加':'添加步骤'} isDisabled={blocked}><Plus size={16}/></Button><Dropdown.Popover placement="bottom start"><Dropdown.Menu className="scenario-step-menu" aria-label="选择要添加的步骤" onAction={key=>add(String(key))}>{stepGroups.map(([title,types])=><Dropdown.Section key={title} aria-label={title}><Header>{title}</Header>{types.map(type=>{const item=stepDefinitions.find(item=>item.type===type)!;return <Dropdown.Item key={item.type} id={item.type} aria-label={item.title} textValue={item.title}><span className="scenario-step-menu-item"><StepIcon type={item.type}/><strong>{item.title}</strong><small>{item.description}</small></span></Dropdown.Item>;})}</Dropdown.Section>)}</Dropdown.Menu></Dropdown.Popover></Dropdown>}</div>
     <Button variant="ghost" className={`scenario-settings-button ${!step?'is-active':''}`} aria-pressed={!step} onPress={()=>select(undefined)}><Settings2 size={14}/>{compact?'场景设置':'场景设置 / 初始变量'}</Button>
     {!readOnly&&!compact&&<div className="scenario-add-step"><Select aria-label="新增步骤类型" value={newType} onValueChange={setNewType}>{stepDefinitions.map(item=><SelectOption key={item.type} value={item.type}>{item.title}</SelectOption>)}</Select><Button className="primary" isDisabled={blocked} onPress={()=>add()}><Plus size={14}/>添加步骤</Button><small className="hint">{step?['loop','periodic'].includes(step.type)?`加入 ${scenarioStepLabel(step)} 的子步骤`:`插入到 ${scenarioStepLabel(step)} 之后`:'加入根步骤末尾'}</small></div>}
     <div className="scenario-step-list" aria-label="步骤顺序">{scene.steps.map(item=>{const key=pathKey(item.path),active=step?.path===item.path;return <div key={key} className="scenario-step-item" style={{paddingInlineStart:`${Math.min(item.depth,8)*14}px`}}>
      <div className={`scenario-step-row ${active?'is-active':''} ${drag.source&&pathKey(drag.source.path)===key?'is-drag-source':''} ${drag.target?.key===key?`is-drop-${drag.target.edge}`:''}`} {...drag.dropProps(key,item.parent,item.index,scenarioStepLabel(item),true)}>
       {!readOnly&&<span className="scenario-drag-handle" draggable={false} aria-disabled={blocked} title="拖动调整顺序；移到行的上半部插入之前，下半部插入之后；Esc 取消。也可使用上移、下移按钮。" aria-label={`拖动步骤 ${item.id}`} onPointerDown={event=>drag.start(event,item.path,scenarioStepLabel(item))} onDragStart={event=>event.preventDefault()}><GripVertical size={14}/></span>}
       <button type="button" className="scenario-step-select" aria-label={`编辑步骤 ${item.id}`} aria-pressed={active} onClick={()=>select(key)}><span><span className="scenario-step-number">{item.index+1}</span>{compact&&<StepIcon type={item.type}/>}<span className="scenario-step-title" title={scenarioStepTitle(item)}>{scenarioStepTitle(item)}</span></span><small title={compact?scenarioStepSummary(value,item):item.id}>{compact?scenarioStepSummary(value,item):item.id}</small></button>
       {['loop','periodic'].includes(item.type)&&<Chip size="sm" variant="soft" color="warning">{nodeAt(scene.root,[...item.path,'steps'])?.children?.length??0}</Chip>}
      </div>
      {!readOnly&&['loop','periodic'].includes(item.type)&&<div className={`scenario-container-drop ${drag.target?.key===`${key}:children`?'is-drop-target':''}`} {...drag.dropProps(`${key}:children`,[...item.path,'steps'],nodeAt(scene.root,[...item.path,'steps'])?.children?.length??0,`${scenarioStepLabel(item)} 子步骤`)}>↳ 放入 {scenarioStepLabel(item)} 子步骤</div>}
     </div>})}{!scene.steps.length&&<p className="hint">还没有步骤。从上方选择步骤类型并添加。</p>}</div>
     {!readOnly&&<div className={`scenario-root-drop ${drag.target?.key==='root'?'is-drop-target':''}`} {...drag.dropProps('root',['steps'],nodeAt(scene.root,['steps'])?.children?.length??0,'根步骤末尾')}>拖到这里，移到根步骤末尾</div>}
    </aside>{compact&&<EditorPaneResize label="步骤列表宽度" value={stepWidth} onChange={setStepWidth} initial={240}/>}<section className="scenario-step-detail" aria-label={step?`步骤参数 ${step.id}`:'场景设置'} key={`${selected??'settings'}:${epoch}`}>
     {step?<>
      {!readOnly&&<div className="scenario-step-actions">
       <Button isDisabled={step.index===0||blocked} aria-label="上移步骤" onPress={()=>applyMove(step.path,step.parent,step.index-1)}><ArrowUp size={14}/>上移</Button>
       <Button isDisabled={step.index>=(nodeAt(scene.root,step.parent)?.children?.length??0)-1||blocked} aria-label="下移步骤" onPress={()=>applyMove(step.path,step.parent,step.index+2)}><ArrowDown size={14}/>下移</Button>
       <Dropdown><Button isDisabled={blocked||containers.every(container=>container.atEnd)} aria-label="移动步骤到其他位置" title="移动到主流程或循环的末尾"><CornerDownRight size={14}/>移动到…<ChevronDown size={12}/></Button>
        <Dropdown.Popover placement="bottom start"><Dropdown.Menu className="scenario-move-menu" aria-label="移动步骤到其他位置" onAction={key=>{const container=containers.find(item=>item.key===key);if(container&&!container.atEnd)applyMove(step.path,container.path,nodeAt(scene.root,container.path)?.children?.length??0);}}>
         <Dropdown.Section><Header>移到所选位置末尾</Header>{containers.map(container=><Dropdown.Item key={container.key} id={container.key} textValue={`${container.title} ${container.description}`} isDisabled={container.atEnd}>
          <span className="scenario-move-menu-item">{container.type==='root'?<Layers3 size={14} aria-hidden="true"/>:<StepIcon type={container.type}/>}<strong>{container.title}</strong><small>{container.description}{container.atEnd?' · 已在此处末尾':pathKey(step.parent)===container.key?' · 当前序列':''}</small></span>
         </Dropdown.Item>)}</Dropdown.Section>
        </Dropdown.Menu></Dropdown.Popover>
       </Dropdown>
       <Button isDisabled={blocked} onPress={()=>work(()=>{const next=duplicateScenarioStep(value,step.path);commit(next.text);setSelected(pathKey(next.path));})}><Copy size={13}/>复制步骤</Button>
       <Button variant="ghost" tone="danger" isDisabled={blocked} onPress={()=>setDeleting(value=>!value)}><Trash2 size={13}/>删除步骤</Button>
      </div>}
      {deleting&&<InlineAlert status="warning" role="alert" className="scenario-editor-notice" title={<>删除 {scenarioStepLabel(step)}{['loop','periodic'].includes(step.type)?' 及全部子步骤':''}？</>} actions={<><Button className="danger" onPress={()=>work(()=>{commit(deleteScenarioStep(value,step.path));setSelected(undefined);})}>确认删除步骤</Button><Button onPress={()=>setDeleting(false)}>保留步骤</Button></>}>关联请求需重新检查。</InlineAlert>}
      <StepForm step={step} rename={id=>commit(renameScenarioStep(value,step.path,id))}/>
     </>:<ScenarioSettings settingsContent={settingsContent}/>}
    </section></div>
   </ViewStateScope></EditingContext.Provider>}
  </ProjectToolTabs>
 </section>;
}

export function ScenarioEditor(props:ComponentProps<typeof ScenarioEditorContent>){return <ViewStateScope name={`scene:${props.filename??props.label}`}><ScenarioEditorContent {...props}/></ViewStateScope>;}

import {ViewStateScope,useViewState,useViewRef} from './view-state';
import {createContext,useCallback,useContext,useEffect,useId,useMemo,useRef,useState} from 'react';
import type {ComponentProps} from 'react';
import {createPortal} from 'react-dom';
import {TextField} from '@heroui/react/textfield';
import {Chip} from '@heroui/react/chip';
import {ArrowDown,ArrowUp,Braces,Copy,GripVertical,Layers3,Plus,Redo2,Settings2,Trash2,Undo2} from 'lucide-react';
import {Button,Checkbox,Details,Input,Label,Select,SelectOption} from './ui';
import {CodeEditor} from './code-editor';
import {ProjectToolTabs} from './project-tool-tabs';
import {useScenarioStepDrag} from './use-scenario-step-drag';
import {stepDefinitions} from './scenario-authoring';
import registrationScene from '../../../examples/scenarios/register-location.json';
import batchScene from '../../../examples/scenarios/batch-location-normal.json';
import {addScenarioStep,deleteScenarioStep,duplicateScenarioStep,moveScenarioStep,nodeAt,nodeText,patchScenario,pathKey,readVisualScenario,renameScenarioStep,scenarioStepLabel,scenarioStepTitle,stringAt,visibleScenarioRequests,type JsonPath,type VisualScenario,type VisualStep} from './scenario-visual-model';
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
interface Editing {text:string;scene:VisualScenario;readOnly:boolean;patch:(path:JsonPath,raw:string|undefined)=>void;pending:(key:string,problem:string|undefined)=>void}
const EditingContext=createContext<Editing>(null!);
const useEditing=()=>useContext(EditingContext);

/** Incomplete numeric/ID input stays visible; it cannot disappear on mode/step changes. */
function DraftInput({label,value,commit,validate,inputMode,hint,placeholder}:{label:string;value:string;commit:(value:string)=>void;validate?:(value:string)=>string|undefined;inputMode?:'text'|'numeric'|'decimal';hint?:string;placeholder?:string}){
 const {pending,readOnly}=useEditing();const pendingKey=useId();const key=`field:${label}`;const [draft,setDraft]=useViewState(key,value),[error,setError]=useViewState(`${key}:error`,'');const committed=useViewRef(`${key}:committed`,value);
 useEffect(()=>{if(committed.current!==value){committed.current=value;setDraft(value);setError('');pending(pendingKey,undefined);}else pending(pendingKey,error||undefined);},[value,pendingKey,pending]);
 useEffect(()=>()=>pending(pendingKey,undefined),[pendingKey,pending]);
 return <TextField fullWidth variant="secondary" isReadOnly={readOnly} isInvalid={Boolean(error)} value={draft} onChange={next=>{
  setDraft(next);let problem=validate?.(next);if(!problem)try{commit(next);}catch(error){problem=error instanceof Error?error.message:String(error);}
  setError(problem??'');pending(pendingKey,problem);
 }}><Label>{label}</Label><Input inputMode={inputMode??'text'} aria-label={label} placeholder={placeholder}/>{(error||hint)&&<small className={error?'failure':'hint'}>{error||hint}</small>}</TextField>;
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
 return <div className="scenario-add-property"><Input aria-label={`${path.join('.')} 新字段名`} placeholder={path.at(-1)==='bindings'?'/data → 填入目标路径':'新字段 / 变量名'} value={name} onChange={event=>setName(event.target.value)}/><Select aria-label={`${path.join('.')} 新字段类型`} value={type} onValueChange={setType}>{Object.keys(scalarDefaults).map(key=><SelectOption key={key} value={key}>{typeLabels[key]}</SelectOption>)}</Select><Button isDisabled={!name||existing.includes(name)} onPress={()=>{patch([...path,name],scalarDefaults[type]);setName('');}}><Plus size={13}/>添加</Button></div>;
}
function JsonFragment({path,label}:{path:JsonPath;label:string}){
 const {text,scene,patch,readOnly,pending}=useEditing(),raw=nodeText(text,nodeAt(scene.root,path));const pendingKey=useId();const key=`fragment:${pathKey(path)}`;const [draft,setDraft]=useViewState(key,raw),[error,setError]=useState('');const committed=useViewRef(`${key}:committed`,raw);
 useEffect(()=>{if(committed.current!==raw){committed.current=raw;setDraft(raw);setError('');pending(pendingKey,undefined);return;}pending(pendingKey,draft!==raw?'字段 JSON 尚未应用':undefined);},[raw,pendingKey,pending]);useEffect(()=>()=>pending(pendingKey,undefined),[pendingKey,pending]);
 return <div className="scenario-fragment"><CodeEditor label={`${label} JSON`} value={draft} readOnly={readOnly} onChange={value=>{setDraft(value);pending(pendingKey,value===raw?undefined:'字段 JSON 尚未应用');}} rows={8}/>{!readOnly&&<div className="project-toolbar"><Button className="primary" isDisabled={draft===raw} onPress={()=>{try{patch(path,draft);setError('');pending(pendingKey,undefined);}catch(error){setError(error instanceof Error?error.message:String(error));}}}>应用此字段 JSON</Button><Button tone="warning" isDisabled={draft===raw} onPress={()=>{setDraft(raw);setError('');pending(pendingKey,undefined);}}>还原此字段</Button></div>}{error&&<p className="failure">{error}</p>}</div>;
}
function ValueForm(props:ComponentProps<typeof ValueFormContent>){return <ViewStateScope name={`value:${pathKey(props.path)}`}><ValueFormContent {...props}/></ViewStateScope>;}
function ValueFormContent({path,label,removable=false,typed=false,depth=0}:{path:JsonPath;label:string;removable?:boolean;typed?:boolean;depth?:number}){
 const {text,scene,patch,readOnly}=useEditing(),node=nodeAt(scene.root,path),raw=nodeText(text,node);if(!node)return null;
 const caption=<div className="scenario-value-heading"><strong>{label}</strong>{!readOnly&&removable&&<Button variant="ghost" tone="danger" isIconOnly aria-label={`移除 ${label}`} onPress={()=>patch(path,undefined)}><Trash2 size={12}/></Button>}</div>;
 if(depth>8)return <Details summary={label}><JsonFragment path={path} label={label}/></Details>;
 if(node.type==='object'){
  const keys=(node.children??[]).map(property=>String(property.children?.[0].value));
  const config=path.at(-1)==='config',optional=config?['count','batchKind','latitudeStep','longitudeStep','secondsStep','jitter','extraSets','maxBodyBytes']:[];
  return <section className="scenario-object-form">{caption}<div className="scenario-fields">{keys.map(key=><ValueForm key={key} path={[...path,key]} label={Object.hasOwn(labels,key)?labels[key]:key} depth={depth+1} removable={typed||path.at(-1)==='bindings'} typed={typed}/>)}</div>
   {!readOnly&&<>{optional.filter(key=>!keys.includes(key)).length>0&&<div className="scenario-optional-fields">{optional.filter(key=>!keys.includes(key)).map(key=><Button key={key} onPress={()=>patch([...path,key],JSON.stringify(defaults[key]))}><Plus size={12}/>{labels[key]}</Button>)}</div>}<AddProperty path={path} existing={keys}/></>}
   <Details summary={`直接编辑${label} JSON`}><JsonFragment path={path} label={label}/></Details>
  </section>;
 }
 if(node.type==='array')return <section className="scenario-object-form">{caption}<div className="scenario-array-items">{(node.children??[]).map((_,i)=><ValueForm key={i} path={[...path,i]} label={`${label} ${i+1}`} removable={!readOnly} typed depth={depth+1}/>)}</div>{!readOnly&&<Button onPress={()=>{
  const children=node.children??[];const position=messages.find(step=>(step.message as {type:string}).type==='position')!.message as {data:unknown};
  const next=path.at(-1)==='extras'?JSON.stringify({id:49,value:'0C'}):path.at(-1)==='records'?JSON.stringify(position.data):children.length?nodeText(text,children.at(-1)):'{}';
  patch([...path,children.length],next);
 }}><Plus size={13}/>添加{label}</Button>}<Details summary={`直接编辑${label} JSON`}><JsonFragment path={path} label={label}/></Details></section>;
 const options=path.at(-1)==='batchKind'||path.at(-1)==='kind';
 return <div className="scenario-scalar">{typed&&<div className="scenario-value-type"><Select aria-label={`${label} 值类型`} value={node.type} disabled={readOnly} onValueChange={type=>patch(path,scalarDefaults[type])}>{Object.keys(scalarDefaults).map(type=><SelectOption key={type} value={type}>{typeLabels[type]}</SelectOption>)}</Select>{!readOnly&&removable&&<Button variant="ghost" tone="danger" isIconOnly aria-label={`移除 ${label}`} onPress={()=>patch(path,undefined)}><Trash2 size={12}/></Button>}</div>}
  {node.type==='boolean'?<Checkbox label={label} checked={Boolean(node.value)} disabled={readOnly} onChange={value=>patch(path,String(value))}>{label}</Checkbox>:options?<EnumField path={path} label={label} values={['normal','blindArea']} names={['正常批量','盲区补报']}/>:node.type==='null'?<Label>{label}<Select aria-label={`${label} 空值类型`} value="null" disabled={readOnly} onValueChange={type=>patch(path,scalarDefaults[type])}>{['null','string','number','object','array'].map(type=><SelectOption key={type} value={type}>{typeLabels[type]}</SelectOption>)}</Select></Label>:<DraftInput label={label} value={node.type==='string'?String(node.value):raw} inputMode={node.type==='number'?'decimal':'text'} validate={node.type==='number'?value=>/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(value)?undefined:'请输入完整的 JSON 数字。':undefined} commit={value=>patch(path,node.type==='string'?JSON.stringify(value):value)}/>}
 </div>;
}
function StepForm({step,rename}:{step:VisualStep;rename:(id:string)=>void}){
 const {scene,patch,readOnly}=useEditing(),definition=stepDefinitions.find(item=>item.type===step.type);
 const fieldPath=(key:string)=>[...step.path,key];
 const available=visibleScenarioRequests(scene,step.path),currentRequest=stringAt(scene.root,fieldPath('request'));
 return <>
  <div className="scenario-form-heading"><div><h3>{scenarioStepTitle(step)}</h3><code>{step.id}</code></div><Chip size="sm" variant="soft" color={step.type==='periodic'||step.type==='loop'?'warning':'accent'}>{step.type}</Chip></div>
  <p className="hint">{definition?.description??'此步骤的字段会原样保留，请切换 JSON 源码编辑。'}</p>
  <div className="scenario-fields">
   <DraftInput label="显示别名（可选）" value={step.alias} commit={alias=>patch(fieldPath('alias'),alias===''?undefined:JSON.stringify(alias))} placeholder="如：注册前等待 5 秒" hint="优先显示在步骤列表，可用中文；留空使用默认步骤名。"/>
   <DraftInput label="步骤 ID" value={step.id} commit={rename} validate={id=>/^[A-Za-z0-9_.-]{1,128}$/.test(id)?undefined:'请输入唯一的字母、数字、点、下划线或短横线。'} hint="请求引用使用此 ID；修改后会同步更新引用。"/>
  </div>
  <div className="scenario-step-fields">{definition?.fields.filter(field=>field.kind!=='steps').map(field=>{
   const path=fieldPath(field.key),node=nodeAt(scene.root,path),label=labels[field.key]??field.key;
   if(!node&&field.optional)return !readOnly?<Button key={field.key} onPress={()=>patch(path,JSON.stringify(defaults[field.key]??{}))}><Plus size={13}/>配置{label}</Button>:null;
   if(!node)return <div key={field.key} className="warning">缺少{label}。{!readOnly&&<Button onPress={()=>patch(path,JSON.stringify(definition.example[field.key]??''))}>补充字段</Button>}</div>;
   if(field.key==='request')return <div key={field.key}><EnumField path={path} label={label} values={available} names={available.map(id=>{const request=scene.steps.find(item=>item.id===id),name=request?scenarioStepLabel(request):id;return id===currentRequest?name:`${name} · 先前发送`;})}/><p className="hint">仅列出当前作用域中先前发送的步骤。{!available.length?'请先添加发送步骤。':''}</p></div>;
   if(field.key==='onFailure')return <EnumField key={field.key} path={path} label={label} values={['recordAndContinue','stopTerminal']} names={['记录失败，继续下一周期','停止当前终端']}/>;
   if(field.key==='state')return <EnumField key={field.key} path={path} label="目标终端状态" values={states} names={stateNames}/>;
   if(field.key==='message'){
    const type=stringAt(scene.root,[...path,'type']);
    return <section key={field.key} className="scenario-message-form"><Label>报文类型<Select aria-label="报文类型" value={type} disabled={readOnly} onValueChange={type=>{
     const template=messages.find(step=>(step.message as {type:string}).type===type)!;patch(path,JSON.stringify(template.message,null,2));
    }}>{!Object.hasOwn(messageNames,type)&&<SelectOption value={type}>{type||'未指定类型'} · 自定义</SelectOption>}{Object.keys(messageNames).map(type=><SelectOption key={type} value={type}>{messageNames[type]}</SelectOption>)}</Select></Label>
    <p className="hint">切换类型使用完整报文模板；已有变量绑定保留，请按新报文检查目标路径。0x0704 仅支持 2013 / 2019。</p>
    {nodeAt(scene.root,[...path,'data'])&&<ValueForm path={[...path,'data']} label="消息体参数"/>}
    <Details summary="直接编辑完整报文 JSON"><JsonFragment path={path} label="发送报文"/></Details></section>;
   }
   return <section key={field.key}><ValueForm path={path} label={label} typed={field.key==='bindings'||field.key==='equals'}/><p className="hint">{field.description}</p></section>;
  })}</div>
  {(step.type==='loop'||step.type==='periodic')&&<p className="hint">子步骤在左侧缩进显示；选中本步骤后点击“添加步骤”，即可加入子步骤。也可把步骤拖到“放入子步骤”区域。</p>}
 </>;
}

function ScenarioEditorContent({value,onChange,label,filename,readOnly=false,onPendingChange,fill=false}:{value:string;fill?:boolean;onChange:(value:string)=>void;label:string;filename?:string;readOnly?:boolean;onPendingChange?:(pending:boolean)=>void}){
 const [mode,setMode]=useViewState<'visual'|'json'>('mode','visual'),[selected,setSelected]=useViewState<string>('step'),[newType,setNewType]=useViewState('newType',()=>readVisualScenario(value).steps.length?'send':'connect'),[target,setTarget]=useViewState('target',''),[error,setError]=useState(''),[epoch,setEpoch]=useViewState('epoch',0),[pendingFields,setPendingFields]=useState<Record<string,string>>({});
 const [deleting,setDeleting]=useState(false);
 const scene=useMemo(()=>readVisualScenario(value),[value]);
 const step=scene.steps.find(step=>pathKey(step.path)===selected),blocked=Object.keys(pendingFields).length>0;
 const history=useViewRef<{past:string[];future:string[];last:string}>('history',{past:[],future:[],last:value});
 const [,refreshHistory]=useState(0);
 useEffect(()=>{if(history.current.last!==value)history.current={past:[],future:[],last:value};},[value]);
 const pending=useCallback((key:string,problem:string|undefined)=>setPendingFields(previous=>{
  if(previous[key]===problem)return previous;const next={...previous};if(problem)next[key]=problem;else delete next[key];return next;
 }),[]);
 const pendingCallback=useRef(onPendingChange);pendingCallback.current=onPendingChange;
 useEffect(()=>{pendingCallback.current?.(blocked);},[blocked]);useEffect(()=>()=>pendingCallback.current?.(false),[]);
 const commit=(next:string)=>{if(readOnly||next===value)return;const h=history.current;h.past.push(value);while(h.past.length>20||h.past.length>1&&h.past.reduce((sum,item)=>sum+item.length,0)>2*1024*1024)h.past.shift();h.future=[];h.last=next;onChange(next);setDeleting(false);};
 const work=(action:()=>void)=>{if(readOnly)return;if(blocked){setError('请先完成当前参数，或点击“还原未完成输入”。');return;}try{action();setError('');}catch(error){setError(error instanceof Error?error.message:String(error));}};
 const patch=(path:JsonPath,raw:string|undefined)=>commit(patchScenario(value,path,raw));
 const select=(key:string|undefined)=>{if(blocked){setError('请先完成当前参数，或还原未完成输入，再切换步骤。');return;}setSelected(key);setTarget('');setDeleting(false);setError('');};
 const applyMove=(source:JsonPath,parent:JsonPath,index:number)=>work(()=>{const next=moveScenarioStep(value,source,parent,index);commit(next.text);setSelected(pathKey(next.path));setTarget('');});
 const drag=useScenarioStepDrag({text:value,disabled:readOnly||blocked||mode!=='visual'||Boolean(scene.issue),onMove:applyMove,onError:setError});
 const containers=[{key:pathKey(['steps']),path:['steps'] as JsonPath,title:'根步骤'},...scene.steps.filter(item=>['loop','periodic'].includes(item.type)&&(!step||!(item.path.length>=step.path.length&&item.path.slice(0,step.path.length).every((part,i)=>part===step.path[i])))).map(item=>({key:pathKey([...item.path,'steps']),path:[...item.path,'steps'],title:`${scenarioStepLabel(item)} 的子步骤`}))];
 const add=()=>work(()=>{
  const parent=step?['loop','periodic'].includes(step.type)?[...step.path,'steps']:step.parent:['steps'];
  const index=step&&!['loop','periodic'].includes(step.type)?step.index+1:nodeAt(scene.root,parent)?.children?.length??0;
  const next=addScenarioStep(value,parent,index,newType),available=visibleScenarioRequests(readVisualScenario(next.text),next.path);
  if(['wait','extract','assert'].includes(newType)&&available.length)next.text=patchScenario(next.text,[...next.path,'request'],JSON.stringify(available.at(-1)));
  commit(next.text);setSelected(pathKey(next.path));setTarget('');
 });
 const undo=(redo=false)=>work(()=>{const h=history.current,from=redo?h.future:h.past,to=redo?h.past:h.future,next=from.pop();if(next===undefined)return;to.push(value);h.last=next;onChange(next);setDeleting(false);refreshHistory(n=>n+1);});
 return <section ref={drag.rootRef} className={`scenario-editor ${drag.source?'is-dragging':''}`} aria-label={`${label}场景编辑器`}>
  {drag.source&&createPortal(<div ref={drag.previewRef} className="scenario-drag-preview" role="status"><GripVertical size={16}/><div><strong>{drag.source.label}</strong><small>{drag.hint}</small></div></div>,drag.rootRef.current!.ownerDocument.body)}
  <ProjectToolTabs label={`${label}编辑方式`} tabs={modes} active={mode} onSelect={mode=>{if(blocked){setError('当前有未完成输入，请先修正或还原。');return;}setMode(mode);setError('');}} context={<div className="scenario-editor-actions">{readOnly?<Chip size="sm" variant="soft">固定引用 · 只读</Chip>:<><Button variant="ghost" isIconOnly aria-label="撤销场景编辑" isDisabled={!history.current.past.length||blocked} onPress={()=>undo()}><Undo2 size={14}/></Button><Button variant="ghost" isIconOnly aria-label="重做场景编辑" isDisabled={!history.current.future.length||blocked} onPress={()=>undo(true)}><Redo2 size={14}/></Button></>}</div>}>
   {error&&<p role="alert" className="scenario-editor-notice warning">{error}</p>}
   {blocked&&<div role="alert" className="scenario-editor-notice warning"><span>有 {Object.keys(pendingFields).length} 项输入尚未应用到 JSON，请先修正。{Object.values(pendingFields)[0]}</span><Button tone="warning" onPress={()=>{setPendingFields({});setEpoch(value=>value+1);setError('');}}>还原未完成输入</Button></div>}
   {mode==='json'?<CodeEditor fill={fill} label={label} filename={filename} readOnly={readOnly} value={value} onChange={commit} rows={24}/>:scene.issue?<div className="scenario-visual-unavailable"><Braces size={25}/><h3>暂时无法使用可视化编排</h3><p>{scene.issue}</p><Button className="primary" onPress={()=>setMode('json')}>打开 JSON 源码</Button><p className="hint">场景原文已保留。修正后可以切回可视化。</p></div>:<EditingContext.Provider value={{text:value,scene,readOnly,patch,pending}}><ViewStateScope name={`step:${selected??'settings'}:${epoch}`}>
    <div className="scenario-builder-layout"><aside className="scenario-step-sidebar" aria-label="场景步骤编排">
     <div className="scenario-step-list-heading"><strong><Layers3 size={15}/>执行步骤</strong><Chip size="sm" variant="soft" color="accent">{scene.steps.length} 步</Chip></div>
     <Button variant="ghost" className={`scenario-settings-button ${!step?'is-active':''}`} aria-pressed={!step} onPress={()=>select(undefined)}><Settings2 size={14}/>场景设置 / 初始变量</Button>
     {!readOnly&&<div className="scenario-add-step"><Select aria-label="新增步骤类型" value={newType} onValueChange={setNewType}>{stepDefinitions.map(item=><SelectOption key={item.type} value={item.type}>{item.title}</SelectOption>)}</Select><Button className="primary" isDisabled={blocked} onPress={add}><Plus size={14}/>添加步骤</Button><small className="hint">{step?['loop','periodic'].includes(step.type)?`加入 ${scenarioStepLabel(step)} 的子步骤`:`插入到 ${scenarioStepLabel(step)} 之后`:'加入根步骤末尾'}</small></div>}
     <div className="scenario-step-list" aria-label="步骤顺序">{scene.steps.map(item=>{const key=pathKey(item.path),active=step?.path===item.path;return <div key={key} className="scenario-step-item" style={{paddingInlineStart:`${Math.min(item.depth,8)*14}px`}}>
      <div className={`scenario-step-row ${active?'is-active':''} ${drag.source&&pathKey(drag.source.path)===key?'is-drag-source':''} ${drag.target?.key===key?`is-drop-${drag.target.edge}`:''}`} {...drag.dropProps(key,item.parent,item.index,scenarioStepLabel(item),true)}>
       {!readOnly&&<span className="scenario-drag-handle" draggable={false} aria-disabled={blocked} title="拖动调整顺序；移到行的上半部插入之前，下半部插入之后；Esc 取消。也可使用上移、下移按钮。" aria-label={`拖动步骤 ${item.id}`} onPointerDown={event=>drag.start(event,item.path,scenarioStepLabel(item))} onDragStart={event=>event.preventDefault()}><GripVertical size={14}/></span>}
       <button type="button" className="scenario-step-select" aria-label={`编辑步骤 ${item.id}`} aria-pressed={active} onClick={()=>select(key)}><span><span className="scenario-step-number">{item.index+1}</span><span className="scenario-step-title" title={scenarioStepTitle(item)}>{scenarioStepTitle(item)}</span></span><small>{item.id}</small></button>
       {['loop','periodic'].includes(item.type)&&<Chip size="sm" variant="soft" color="warning">{nodeAt(scene.root,[...item.path,'steps'])?.children?.length??0}</Chip>}
      </div>
      {!readOnly&&['loop','periodic'].includes(item.type)&&<div className={`scenario-container-drop ${drag.target?.key===`${key}:children`?'is-drop-target':''}`} {...drag.dropProps(`${key}:children`,[...item.path,'steps'],nodeAt(scene.root,[...item.path,'steps'])?.children?.length??0,`${scenarioStepLabel(item)} 子步骤`)}>↳ 放入 {scenarioStepLabel(item)} 子步骤</div>}
     </div>})}{!scene.steps.length&&<p className="hint">还没有步骤。从上方选择步骤类型并添加。</p>}</div>
     {!readOnly&&<div className={`scenario-root-drop ${drag.target?.key==='root'?'is-drop-target':''}`} {...drag.dropProps('root',['steps'],nodeAt(scene.root,['steps'])?.children?.length??0,'根步骤末尾')}>拖到这里，移到根步骤末尾</div>}
    </aside><section className="scenario-step-detail" aria-label={step?`步骤参数 ${step.id}`:'场景设置'} key={`${selected??'settings'}:${epoch}`}>
     {step?<>
      {!readOnly&&<div className="scenario-step-actions"><Button isDisabled={step.index===0||blocked} aria-label="上移步骤" onPress={()=>applyMove(step.path,step.parent,step.index-1)}><ArrowUp size={14}/>上移</Button><Button isDisabled={step.index>=(nodeAt(scene.root,step.parent)?.children?.length??0)-1||blocked} aria-label="下移步骤" onPress={()=>applyMove(step.path,step.parent,step.index+2)}><ArrowDown size={14}/>下移</Button><Button isDisabled={blocked} onPress={()=>work(()=>{const next=duplicateScenarioStep(value,step.path);commit(next.text);setSelected(pathKey(next.path));})}><Copy size={13}/>复制步骤</Button><Button variant="ghost" tone="danger" isDisabled={blocked} onPress={()=>setDeleting(value=>!value)}><Trash2 size={13}/>删除步骤</Button></div>}
      {deleting&&<div role="alert" className="scenario-editor-notice warning"><span>删除 {scenarioStepLabel(step)}{['loop','periodic'].includes(step.type)?' 及全部子步骤':''}？关联请求需重新检查。</span><Button className="danger" onPress={()=>work(()=>{commit(deleteScenarioStep(value,step.path));setSelected(undefined);})}>确认删除步骤</Button><Button onPress={()=>setDeleting(false)}>保留步骤</Button></div>}
      <StepForm step={step} rename={id=>commit(renameScenarioStep(value,step.path,id))}/>
      {!readOnly&&<div className="scenario-move-target"><Select aria-label="移动到步骤序列" value={target} disabled={blocked} onValueChange={setTarget}><SelectOption value="">选择目标序列</SelectOption>{containers.map(container=><SelectOption key={container.key} value={container.key}>{container.title}</SelectOption>)}</Select><Button isDisabled={!target||blocked} onPress={()=>{const container=containers.find(item=>item.key===target);if(container)applyMove(step.path,container.path,nodeAt(scene.root,container.path)?.children?.length??0);}}>移动到末尾</Button></div>}
     </>:<><div className="scenario-form-heading"><h3>场景设置</h3><Chip size="sm" variant="soft" color="accent">格式版本 1</Chip></div><DraftInput label="场景显示名称" value={stringAt(scene.root,['name'])} commit={name=>patch(['name'],JSON.stringify(name))}/><p className="hint">连接地址、TCP / UDP 和终端号码取自终端配置。左侧步骤按顺序执行；周期块独立运行。</p>{nodeAt(scene.root,['variables'])?<ValueForm path={['variables']} label="初始变量" typed/>:!readOnly&&<Button onPress={()=>patch(['variables'],'{}')}><Plus size={13}/>配置初始变量</Button>}<p className="hint">变量名不能覆盖 terminal. / generation. 内置变量。设置数字、文本等值时请保留正确类型。</p></>}
    </section></div>
   </ViewStateScope></EditingContext.Provider>}
  </ProjectToolTabs>
 </section>;
}

export function ScenarioEditor(props:ComponentProps<typeof ScenarioEditorContent>){return <ViewStateScope name={`scene:${props.filename??props.label}`}><ScenarioEditorContent {...props}/></ViewStateScope>;}

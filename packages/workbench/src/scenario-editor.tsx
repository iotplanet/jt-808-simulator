import {useWorkbenchTranslation} from './localization-react';
import {LocalizedError,errorMessage,formatNumber,translate as t} from './localization.ts';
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


const states=['prepared','connecting','endpointReady','registering','registered','authenticating','online','waitingReconnect','stopped','failed'];
const stateNames=()=>[t('scenarios:editor.prepared'),t('scenarios:editor.connecting'),t('scenarios:editor.endpointReady'),t('scenarios:editor.registering'),t('scenarios:editor.registered'),t('scenarios:editor.authenticating'),t('scenarios:editor.online'),t('scenarios:editor.waitingReconnect'),t('scenarios:editor.stopped'),t('scenarios:editor.failed')];
const labels:Record<string,string>={get message(){return t('scenarios:fields.message');},get bindings(){return t('scenarios:fields.bindings');},get request(){return t('scenarios:fields.request');},get timeout(){return t('scenarios:fields.timeout');},get path(){return t('scenarios:fields.path');},get variable(){return t('scenarios:fields.variable');},get equals(){return t('scenarios:fields.equals');},get duration(){return t('scenarios:fields.duration');},get count(){return t('scenarios:fields.count');},get interval(){return t('scenarios:fields.interval');},get onFailure(){return t('scenarios:fields.onFailure');},get resumeAfterReconnect(){return t('scenarios:fields.resume');},get config(){return t('scenarios:fields.config');},get hex(){return t('scenarios:fields.hex');},get response(){return t('scenarios:fields.response');},get base(){return t('scenarios:fields.base');},get latitude(){return t('scenarios:fields.latitude');},get longitude(){return t('scenarios:fields.longitude');},get status(){return t('scenarios:fields.status');},get alarm(){return t('scenarios:fields.alarm');},get altitude(){return t('scenarios:fields.altitude');},get speed(){return t('scenarios:fields.speed');},get direction(){return t('scenarios:fields.direction');},get time(){return t('scenarios:fields.time');},get year(){return t('scenarios:fields.year');},get month(){return t('scenarios:fields.month');},get day(){return t('scenarios:fields.day');},get hour(){return t('scenarios:fields.hour');},get minute(){return t('scenarios:fields.minute');},get second(){return t('scenarios:fields.second');},get extras(){return t('scenarios:fields.extras');},get latitudeStep(){return t('scenarios:fields.latitudeStep');},get longitudeStep(){return t('scenarios:fields.longitudeStep');},get secondsStep(){return t('scenarios:fields.secondsStep');},get jitter(){return t('scenarios:fields.jitter');},get batchKind(){return t('scenarios:fields.batchKind');},get extraSets(){return t('scenarios:fields.extraSets');},get maxBodyBytes(){return t('scenarios:fields.maxBodyBytes');},get data(){return t('scenarios:fields.data');},get provinceId(){return t('scenarios:fields.provinceId');},get cityId(){return t('scenarios:fields.cityId');},get manufacturer(){return t('scenarios:fields.manufacturer');},get terminalModel(){return t('scenarios:fields.terminalModel');},get terminalId(){return t('scenarios:fields.terminalId');},get plateColor(){return t('scenarios:fields.plateColor');},get vehicleIdentification(){return t('scenarios:fields.vehicleIdentification');},get authenticationCode(){return t('scenarios:fields.authenticationCode');},get imei(){return t('scenarios:fields.imei');},get softwareVersion(){return t('scenarios:fields.softwareVersion');},get kind(){return t('scenarios:fields.batchKind');},get records(){return t('scenarios:fields.records');},get messageId(){return t('scenarios:fields.messageId');},get serialNumber(){return t('scenarios:fields.serialNumber');},get value(){return t('scenarios:fields.value');},get id(){return t('scenarios:fields.id');}};
const defaults:Record<string,unknown>={bindings:{},response:{messageId:2,serialNumber:1},onFailure:'recordAndContinue',resumeAfterReconnect:false,count:1,batchKind:'normal',latitudeStep:0,longitudeStep:0,secondsStep:1,jitter:0,extraSets:[],maxBodyBytes:4194304};
const scalarDefaults:Record<string,string>={string:'""',number:'0',boolean:'false',null:'null',object:'{}',array:'[]'};
const typeLabels:Record<string,string>={get string(){return t('scenarios:types.string');},get number(){return t('scenarios:types.number');},get boolean(){return t('scenarios:types.boolean');},get null(){return t('scenarios:types.null');},get object(){return t('scenarios:types.object');},get array(){return t('scenarios:types.array');}};
function sends(steps:Record<string,unknown>[]):Record<string,unknown>[] {return steps.flatMap(step=>[...(step.type==='send'?[step]:[]),...sends((step.steps??[]) as typeof steps)]);}
const messages=[...sends(registrationScene.steps),...sends(batchScene.steps)].filter((step,index,all)=>all.findIndex(other=>(other.message as {type:string}).type===(step.message as {type:string}).type)===index);
const messageNames:Record<string,string>={get registration(){return t('scenarios:editor.registration');},get authentication(){return t('scenarios:editor.authentication');},get heartbeat(){return t('scenarios:editor.heartbeat');},get position(){return t('scenarios:editor.position');},get batchLocation(){return t('scenarios:editor.batch');}};
const stepGroups=[['connection',['connect','disconnect','send','rawSend']],['wait',['delay','wait','waitState','assert']],['variables',['extract','generateLocation']],['loops',['loop','periodic']]] as const;
type MessageLayout='stacked'|'split';
type ComparisonKind='message'|'bindings'|'value';
interface MessageView {layout:MessageLayout;width:number|undefined;setLayout:(value:MessageLayout)=>void;setWidth:(value:number)=>void}
interface PendingField {problem:string|Error;inline:boolean}
interface Editing {text:string;scene:VisualScenario;readOnly:boolean;compact:boolean;messageView:MessageView;bindingsView:MessageView;patch:(path:JsonPath,raw:string|undefined)=>void;syncFragment:(kind:ComparisonKind,path:JsonPath,raw:string)=>void;pending:(key:string,problem:string|Error|undefined,inline?:boolean)=>void}
const EditingContext=createContext<Editing>(null!);
const useEditing=()=>useContext(EditingContext);

/** Incomplete numeric/ID input stays visible; it cannot disappear on mode/step changes. */
function DraftInput({stateId,label,caption,value,commit,validate,inputMode,hint,placeholder}:{stateId:string;label:string;caption?:ReactNode;value:string;commit:(value:string)=>void;validate?:(value:string)=>string|undefined;inputMode?:'text'|'numeric'|'decimal';hint?:string;placeholder?:string}){
 useWorkbenchTranslation();
 const {pending,readOnly}=useEditing();const pendingKey=useId();const key=`field:${stateId}`;const [draft,setDraft]=useViewState(key,value),[error,setError]=useViewState<string|Error>(`${key}:error`,'');const committed=useViewRef(`${key}:committed`,value);
 useEffect(()=>{if(committed.current!==value){committed.current=value;setDraft(value);setError('');pending(pendingKey,undefined);}else pending(pendingKey,error||undefined);},[value,pendingKey,pending]);
 useEffect(()=>()=>pending(pendingKey,undefined),[pendingKey,pending]);
 return <TextField fullWidth isReadOnly={readOnly} isInvalid={Boolean(error)} value={draft} onChange={next=>{
  setDraft(next);let problem:string|Error|undefined=validate?.(next);if(!problem)try{commit(next);}catch(error){problem=error instanceof Error?error:String(error);}
  setError(problem??'');pending(pendingKey,problem);
 }}><Label>{caption??label}{caption&&<span className="sr-only"> {label}</span>}</Label><Input inputMode={inputMode??'text'} aria-label={label} placeholder={placeholder}/>{(error||hint)&&<small className={error?'failure':'hint'}>{error?validate?.(draft)??errorMessage(error):hint}</small>}</TextField>;
}
function EnumField({path,label,values,names}:{path:JsonPath;label:string;values:readonly string[];names?:readonly string[]}){
 useWorkbenchTranslation();
 const {scene,patch,readOnly}=useEditing(),current=stringAt(scene.root,path);
 return <Label>{label}<Select aria-label={label} value={current} disabled={readOnly} onValueChange={value=>patch(path,JSON.stringify(value))}>
  {!values.includes(current)&&<SelectOption value={current}>{current||t('scenarios:editor.choose')}{current?t('scenarios:editor.currentValue'):''}</SelectOption>}
  {values.map((value,i)=><SelectOption key={value} value={value}>{names?.[i]??value}</SelectOption>)}
 </Select></Label>;
}
function AddProperty({path,existing}:{path:JsonPath;existing:readonly string[]}){
 useWorkbenchTranslation();
 const {patch}=useEditing();const [name,setName]=useViewState('addName',''),[type,setType]=useViewState('addType','string');
 const bindings=path.at(-1)==='bindings';
 return <div className={`scenario-add-property${bindings?' scenario-binding-add':''}`}>{bindings&&<span className="scenario-binding-add-title"><Plus size={13}/>{t('scenarios:editor.addBinding')}</span>}<Input aria-label={t('scenarios:editor.newFieldName',{path:path.join('.')})} placeholder={bindings?t('scenarios:editor.bindingPlaceholder'):t('scenarios:editor.fieldPlaceholder')} value={name} onChange={event=>setName(event.target.value)}/><Select aria-label={t('scenarios:editor.newFieldType',{path:path.join('.')})} value={type} onValueChange={setType}>{Object.keys(scalarDefaults).map(key=><SelectOption key={key} value={key}>{typeLabels[key]}</SelectOption>)}</Select><Button tone={bindings?'accent':undefined} isDisabled={!name||existing.includes(name)} onPress={()=>{patch([...path,name],scalarDefaults[type]);setName('');}}><Plus size={13}/>{t('scenarios:editor.add')}</Button></div>;
}
function JsonFragment({path,label,fill=false,autoSync,onSyncPending}:{path:JsonPath;label:string;fill?:boolean;autoSync:ComparisonKind;onSyncPending:(pending:boolean)=>void}){
 useWorkbenchTranslation();
 const {text,scene,syncFragment,readOnly,pending}=useEditing(),raw=nodeText(text,nodeAt(scene.root,path));const pendingKey=useId();const key=`fragment:${pathKey(path)}`;const [draft,setDraft]=useViewState(key,raw),[error,setError]=useState<string|Error>('');const committed=useViewRef(`${key}:committed`,raw),latest=useRef({syncFragment,path});latest.current={syncFragment,path};
 const syncLabel=autoSync==='value'?label:autoSync==='bindings'?t('scenarios:fields.bindings'):t('scenarios:visual.message'),restoreLabel=t('scenarios:editor.restoreJson',{label:syncLabel});
 const incoming=committed.current!==raw;
 useEffect(()=>{if(committed.current!==raw){committed.current=raw;setDraft(raw);setError('');pending(pendingKey,undefined);return;}pending(pendingKey,draft!==raw?t('scenarios:editor.unsynced',{label:syncLabel}):undefined,true);},[raw,pendingKey,pending]);useEffect(()=>()=>pending(pendingKey,undefined),[pendingKey,pending]);
 // Commit valid input before paint. Normal typing must not briefly disable the
 // form, toolbar and save action for every key; only invalid drafts block them.
 useLayoutEffect(()=>{
  if(incoming||draft===raw||readOnly){pending(pendingKey,undefined);onSyncPending(false);return;}
  try{latest.current.syncFragment(autoSync,latest.current.path,draft);setError('');pending(pendingKey,undefined);onSyncPending(false);}catch(error){const problem=error instanceof Error?error:String(error);setError(problem);pending(pendingKey,problem,true);onSyncPending(true);}
 },[autoSync,readOnly,incoming,draft,raw,onSyncPending,pending,pendingKey]);
 const restore=()=>{setDraft(raw);setError('');pending(pendingKey,undefined,true);onSyncPending(false);};
 return <div className={`scenario-fragment${fill?' is-fill':''}`}>
  {!readOnly&&<div className="scenario-message-sync" role="status"><span className={error?'warning':'success'} title={error?errorMessage(error):t('scenarios:editor.synced')}>{error?errorMessage(error):t('scenarios:editor.synced')}</span><Button className={`scenario-message-reset${draft===raw?' is-placeholder':''}`} variant="ghost" tone="warning" isIconOnly aria-label={restoreLabel} title={restoreLabel} aria-hidden={draft===raw||undefined} isDisabled={draft===raw} onPress={restore}><RotateCcw size={14}/></Button></div>}
  <CodeEditor stateId="scenario-editor:codeeditor:1" fill={fill} label={`${label} JSON`} value={draft} readOnly={readOnly} onChange={value=>{setDraft(value);setError('');}} rows={8}/>
 </div>;
}
function ValueForm(props:ComponentProps<typeof ValueFormContent>){
 useWorkbenchTranslation();return <ViewStateScope name={`value:${pathKey(props.path)}`}><ValueFormRoot {...props}/></ViewStateScope>;}
function ValueFormRoot(props:ComponentProps<typeof ValueFormContent>){
 useWorkbenchTranslation();
 const {scene}=useEditing(),node=nodeAt(scene.root,props.path),complex=node?.type==='object'||node?.type==='array',canCompare=props.showJsonEditor!==false;
 // Write this transition to the view store so a scalar intermediate value can
 // still be repaired through JSON after a full-screen or step remount.
 const [visited,setVisited]=useViewState('comparisonVisited',false);
 useEffect(()=>{if(canCompare&&complex&&!visited)setVisited(true);},[canCompare,complex,visited,setVisited]);
 return canCompare&&(complex||visited)?<ValueComparison {...props}/>:<ValueFormContent {...props}/>;
}
function ValueComparison(props:ComponentProps<typeof ValueFormContent>){
 useWorkbenchTranslation();
 const [layout,setLayout]=useViewState<MessageLayout>('layout','stacked'),[width,setWidth]=useViewState<number|undefined>('width',undefined),[jsonPending,setJsonPending]=useState(false);
 return <ComparisonPane kind="value" path={props.path} title={props.label} sourceTitle={`${props.label} JSON`} sourceLabel={props.label} formLabel={t('scenarios:editor.dynamicForm',{label:props.label})} resizeLabel={t('scenarios:editor.splitWidth',{label:props.label})} view={{layout,setLayout,width,setWidth}} jsonPending={jsonPending} onSyncPending={setJsonPending} description={props.description} hint={t('scenarios:editor.valueHint')}><ValueFormContent {...props} showHeading={false} showJsonEditor={false}/></ComparisonPane>;
}
function ValueFormContent({path,label,removable=false,typed=false,depth=0,showHeading=true}:{path:JsonPath;label:string;removable?:boolean;typed?:boolean;depth?:number;showHeading?:boolean;showJsonEditor?:boolean;description?:string}){
 useWorkbenchTranslation();
 const {text,scene,patch,readOnly}=useEditing(),node=nodeAt(scene.root,path),raw=nodeText(text,node);if(!node)return null;
 const caption=showHeading&&<div className="scenario-value-heading"><strong>{label}</strong>{!readOnly&&removable&&<Button variant="ghost" tone="danger" isIconOnly aria-label={t('scenarios:editor.removeNamed',{label:label})} onPress={()=>patch(path,undefined)}><Trash2 size={12}/></Button>}</div>;
 if(depth>8)return <p className="hint">{t('scenarios:editor.deepValue',{label:label})}</p>;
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
 }}><Plus size={13}/>{t('scenarios:editor.add')}{label}</Button>}</section>;
 const options=path.at(-1)==='batchKind'||path.at(-1)==='kind',binding=path.at(-2)==='bindings';
 const typeControl=typed&&<Select aria-label={t('scenarios:editor.valueType',{label:label})} value={node.type} disabled={readOnly} onValueChange={type=>patch(path,scalarDefaults[type])}>{Object.keys(scalarDefaults).map(type=><SelectOption key={type} value={type}>{typeLabels[type]}</SelectOption>)}</Select>;
 const remove=!readOnly&&removable&&<Button variant="ghost" tone="danger" isIconOnly aria-label={t('scenarios:editor.removeNamed',{label:label})} title={t('scenarios:editor.removeNamed',{label:label})} onPress={()=>patch(path,undefined)}><Trash2 size={13}/></Button>;
 const editor=node.type==='boolean'?<Checkbox label={label} checked={Boolean(node.value)} disabled={readOnly} onChange={value=>patch(path,String(value))}>{label}</Checkbox>:options?<EnumField path={path} label={label} values={['normal','blindArea']} names={[t('scenarios:editor.normalBatch'),t('scenarios:editor.blindBatch')]}/>:node.type==='null'?<Label>{binding?t('scenarios:editor.sourceVariable'):label}<Select aria-label={t('scenarios:editor.nullType',{label:label})} value="null" disabled={readOnly} onValueChange={type=>patch(path,scalarDefaults[type])}>{['null','string','number','object','array'].map(type=><SelectOption key={type} value={type}>{typeLabels[type]}</SelectOption>)}</Select></Label>:<DraftInput stateId={pathKey(path)} label={label} caption={binding?t('scenarios:editor.sourceVariable'):undefined} value={node.type==='string'?String(node.value):raw} inputMode={node.type==='number'?'decimal':'text'} validate={node.type==='number'?value=>/^-?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(value)?undefined:t('scenarios:editor.invalidNumber'):undefined} commit={value=>patch(path,node.type==='string'?JSON.stringify(value):value)}/>;
 if(binding)return <Card variant="secondary" className="scenario-binding-item"><Card.Header className="scenario-binding-heading"><span className="scenario-binding-path" title={label}><Link2 size={14}/><code>{label.startsWith('/data/')?<><span>/data/</span>{label.slice(6)}</>:label}</code></span>{remove}</Card.Header><Card.Content className="scenario-binding-controls">{typeControl&&<Label>{t('scenarios:editor.valueTypeLabel')}{typeControl}</Label>}{editor}</Card.Content></Card>;
 return <div className="scenario-scalar">{typed&&<div className="scenario-value-type">{typeControl}{remove}</div>}{editor}</div>;
}
function ComparisonForm(props:{kind:'message'|'bindings';path:JsonPath;jsonPending:boolean;onSyncPending:(pending:boolean)=>void}){
 useWorkbenchTranslation();
 // Retain the former object/JSON view scope so existing binding drafts survive.
 return props.kind==='bindings'?<ViewStateScope name={`value:${pathKey(props.path)}`}><ComparisonFormContent {...props}/></ViewStateScope>:<ComparisonFormContent {...props}/>;
}
function ComparisonFormContent({kind,path,jsonPending,onSyncPending}:{kind:'message'|'bindings';path:JsonPath;jsonPending:boolean;onSyncPending:(pending:boolean)=>void}){
 useWorkbenchTranslation();
 const {scene,messageView,bindingsView}=useEditing(),isMessage=kind==='message';
 return <ComparisonPane kind={kind} path={path} title={isMessage?t('scenarios:editor.messageContent'):t('scenarios:fields.bindings')} sourceTitle={isMessage?t('scenarios:editor.completeMessage'):t('scenarios:editor.bindingsJson')} sourceLabel={isMessage?t('scenarios:fields.message'):t('scenarios:fields.bindings')} formLabel={isMessage?t('scenarios:editor.messageForm'):t('scenarios:editor.bindingsForm')} resizeLabel={t('scenarios:editor.splitWidth',{label:isMessage?t('scenarios:visual.message'):t('scenarios:fields.bindings')})} view={isMessage?messageView:bindingsView} jsonPending={jsonPending} onSyncPending={onSyncPending} hint={isMessage?t('scenarios:editor.messageHint'):t('scenarios:editor.bindingsHint')}>
  {!isMessage?<ValueFormContent path={path} label={t('scenarios:editor.bindingItems')} typed showJsonEditor={false}/>:nodeAt(scene.root,[...path,'data'])?<ValueForm path={[...path,'data']} label={t('scenarios:fields.data')} showJsonEditor={false}/>:<p className="hint">{t('scenarios:editor.noBody')}</p>}
 </ComparisonPane>;
}
function ComparisonPane({kind,path,title,sourceTitle,sourceLabel,formLabel,resizeLabel,view,jsonPending,onSyncPending,hint,description,children}:{kind:ComparisonKind;path:JsonPath;title:string;sourceTitle:string;sourceLabel:string;formLabel:string;resizeLabel:string;view:MessageView;jsonPending:boolean;onSyncPending:(pending:boolean)=>void;hint:string;description?:string;children:ReactNode}){
 useWorkbenchTranslation();
 const root=useRef<HTMLElement>(null),sourceId=useId(),detailsTitle=t('scenarios:editor.directEdit',{title:sourceTitle});
 const [width,setWidth]=useState(0),[expanded,setExpanded]=useViewState(`details:${kind}:${pathKey(path)}`,false),[visited,setVisited]=useViewState(kind==='message'?'messageJsonVisited':kind==='bindings'?'bindingsJsonVisited':'valueJsonVisited',false);
 useLayoutEffect(()=>{const node=root.current;if(!node)return;const style=getComputedStyle(node);setWidth(Math.round(node.clientWidth-parseFloat(style.paddingLeft)-parseFloat(style.paddingRight)));const observer=new ResizeObserver(entries=>setWidth(Math.round(entries[0].contentRect.width)));observer.observe(node);return()=>observer.disconnect();},[]);
 const split=view.layout==='split'&&width>=680,open=split||expanded;
 useEffect(()=>{if(open&&!visited)setVisited(true);if(split&&!expanded)setExpanded(true);},[open,visited,setVisited,split,expanded,setExpanded]);
 const maxWidth=Math.max(240,width-324),formWidth=Math.max(240,Math.min(maxWidth,view.width??Math.floor((width-4)/2)));
 return <section ref={root} className={`scenario-message-form${kind==='bindings'?' scenario-bindings-form':kind==='value'?' scenario-value-comparison':''}${split?' is-split':''}`} aria-label={title} style={{'--message-form-width':`${formWidth}px`} as CSSProperties}>
  <header className="scenario-message-toolbar"><strong>{title}</strong><ToggleButtonGroup size="sm" selectionMode="single" disallowEmptySelection selectedKeys={[view.layout]} onSelectionChange={keys=>{const next=Array.from(keys)[0];if(next==='stacked'||next==='split')view.setLayout(next);}} aria-label={t('scenarios:editor.layout',{title:title})}><ToggleButton id="stacked" aria-label={t('scenarios:editor.stacked')}><Rows2 size={14}/>{t('scenarios:editor.stacked')}</ToggleButton><ToggleButton id="split" aria-label={t('scenarios:editor.split')}><Columns2 size={14}/>{t('scenarios:editor.split')}</ToggleButton></ToggleButtonGroup></header>
  {description&&<p className="scenario-comparison-description hint">{description}</p>}
  {view.layout==='split'&&!split&&width>0&&<p className="scenario-message-narrow hint">{t('scenarios:editor.narrow')}</p>}
  <div className="scenario-message-body">
   <div className="scenario-message-fields" aria-label={formLabel} aria-disabled={jsonPending} inert={jsonPending||undefined}>{children}</div>
   {split&&<EditorPaneResize label={resizeLabel} value={formWidth} onChange={view.setWidth} min={240} max={maxWidth} initial={Math.floor((width-4)/2)}/>}
   <section className="scenario-message-source" aria-label={t('scenarios:editor.sourceEditor',{title:sourceTitle})}>
    <header className="scenario-message-source-heading">{split?<strong><Braces size={14}/>{sourceTitle}</strong>:<Button variant="ghost" aria-expanded={open} aria-controls={sourceId} onPress={()=>setExpanded(value=>!value)}>{open?<ChevronUp size={14}/>:<ChevronDown size={14}/>} {detailsTitle}</Button>}</header>
    <div id={sourceId} className="scenario-message-source-body" hidden={!open}>
     <p className="hint">{hint}</p>
     {(visited||open)&&<ViewStateScope name={`details:${kind}:${pathKey(path)}`}><JsonFragment path={path} label={sourceLabel} fill={split} autoSync={kind} onSyncPending={onSyncPending}/></ViewStateScope>}
    </div>
   </section>
  </div>
 </section>;
}

function ScenarioSettings({settingsContent}:{settingsContent?:ReactNode}){
 useWorkbenchTranslation();
 const {scene,patch,readOnly,compact}=useEditing();
 const variablesHint=t('scenarios:editor.variablesHint');
 const name=<DraftInput stateId="scenario-name" label={t('scenarios:editor.displayName')} value={stringAt(scene.root,['name'])} commit={name=>patch(['name'],JSON.stringify(name))}/>;
 return <div className="scenario-settings-form">
  <Card className="scenario-parameter-panel scenario-settings-card" role="region" aria-label={t('scenarios:editor.basics')}>
   <Card.Header className="scenario-settings-heading"><Card.Title className="scenario-settings-title"><Settings2 size={15}/>{t('scenarios:editor.settings')}</Card.Title><Chip size="sm" variant="soft" color="accent">{t('scenarios:editor.formatVersion')}</Chip></Card.Header>
   <Card.Content className="scenario-settings-content">
    {settingsContent}
    {compact&&settingsContent!==undefined?<Details stateId="scenario-editor:details:2" className="scenario-settings-name" summary={t('scenarios:editor.advancedName')}>{name}<p className="hint">{t('scenarios:editor.nameNote')}</p></Details>:name}
    <p className="hint scenario-settings-note">{t('scenarios:editor.connectionNote')}</p>
   </Card.Content>
  </Card>
  {nodeAt(scene.root,['variables'])?<ValueForm path={['variables']} label={t('scenarios:editor.variables')} typed description={variablesHint}/>:<Card className="scenario-parameter-panel scenario-settings-card" role="region" aria-label={t('scenarios:editor.variables')}>
   <Card.Header className="scenario-settings-heading"><Card.Title className="scenario-settings-title"><Variable size={15}/>{t('scenarios:editor.variables')}</Card.Title><Chip size="sm" variant="soft">{t('scenarios:editor.optional')}</Chip></Card.Header>
   <Card.Content className="scenario-settings-content"><p className="hint">{readOnly?t('scenarios:editor.noVariables'):t('scenarios:editor.variablesNote')}</p>{!readOnly&&<Button variant="secondary" tone="accent" onPress={()=>patch(['variables'],'{}')}><Plus size={13}/>{t('scenarios:editor.configureVariables')}</Button>}<p className="hint scenario-settings-note">{variablesHint}</p></Card.Content>
  </Card>}
 </div>;
}

function StepForm({step,rename}:{step:VisualStep;rename:(id:string)=>void}){
 useWorkbenchTranslation();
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
  if(!node&&field.optional)return !readOnly?<section key={field.key} className={compared(field)?'scenario-parameter-panel scenario-optional-panel':'scenario-parameter-field'}><Button onPress={()=>patch(path,JSON.stringify(defaults[field.key]??{}))}><Plus size={13}/>{t('scenarios:editor.configureNamed',{label})}</Button></section>:null;
  if(!node)return <InlineAlert key={field.key} status="warning" title={t('scenarios:editor.missingNamed',{label:label})} actions={!readOnly&&<Button tone="warning" onPress={()=>patch(path,JSON.stringify(definition!.example[field.key]??''))}>{t('scenarios:editor.addField')}</Button>}/>;
  if(field.key==='message')return <ComparisonForm key={field.key} kind="message" path={path} jsonPending={messagePending} onSyncPending={setMessagePending}/>;
  if(field.key==='bindings')return <ComparisonForm key={field.key} kind="bindings" path={path} jsonPending={bindingsPending} onSyncPending={setBindingsPending}/>;
  const complex=node.type==='object'||node.type==='array';
  const control=field.key==='request'?<EnumField path={path} label={label} values={available} names={available.map(id=>{const request=scene.steps.find(item=>item.id===id),name=request?scenarioStepLabel(request):id;return id===currentRequest?name:t('scenarios:editor.priorSend',{name:name});})}/>:field.key==='onFailure'?<EnumField path={path} label={label} values={['recordAndContinue','stopTerminal']} names={[t('scenarios:editor.recordContinue'),t('scenarios:editor.stopTerminal')]}/>:field.key==='state'?<EnumField path={path} label={t('scenarios:editor.targetState')} values={states} names={stateNames()}/>:<ValueForm path={path} label={label} typed={field.key==='equals'} description={compared(field)?field.description:undefined}/>;
  return <section key={field.key} className={compared(field)?`scenario-compared-field${complex?'':' scenario-parameter-panel'}`:'scenario-parameter-field'}>{control}{!complex&&<p className="hint">{field.key==='request'?`${t('scenarios:editor.requestHint')} ${!available.length?t('scenarios:editor.addSendFirst'):''}`:field.description}</p>}</section>;
 };

 return <>
  <section className="scenario-step-overview" aria-label={t('scenarios:editor.stepBasics')}>
  <div className="scenario-form-heading"><div><h3>{scenarioStepTitle(step)}</h3><code>{step.id}</code></div><Chip size="sm" variant="soft" color={step.type==='periodic'||step.type==='loop'?'warning':'accent'}>{step.type}</Chip></div>
  <p className="hint">{definition?.description??t('scenarios:editor.customStepHint')}</p>
  <div className="scenario-fields scenario-step-basics">
   <DraftInput stateId="step-alias" label={t('scenarios:editor.alias')} value={step.alias} commit={alias=>patch(fieldPath('alias'),alias===''?undefined:JSON.stringify(alias))} placeholder={t('scenarios:editor.aliasPlaceholder')} hint={t('scenarios:editor.aliasHint')}/>
   {!compact&&<DraftInput stateId="step-id" label={t('scenarios:editor.stepId')} value={step.id} commit={rename} validate={id=>/^[A-Za-z0-9_.-]{1,128}$/.test(id)?undefined:t('scenarios:editor.invalidId')} hint={t('scenarios:editor.idHint')}/>}
   {hasMessage&&<div className="scenario-message-type"><Label>{t('scenarios:editor.messageType')}<Select aria-label={t('scenarios:editor.messageType')} value={messageType} disabled={readOnly||messagePending} onValueChange={type=>{
    const template=messages.find(step=>(step.message as {type:string}).type===type)!;patch(messagePath,JSON.stringify(template.message,null,2));
   }}>{!Object.hasOwn(messageNames,messageType)&&<SelectOption value={messageType}>{messageType||t('scenarios:editor.unspecifiedType')}{t('scenarios:editor.customSuffix')}</SelectOption>}{Object.keys(messageNames).map(type=><SelectOption key={type} value={type}>{messageNames[type]}</SelectOption>)}</Select></Label><p className="hint">{t('scenarios:editor.changeTypeHint')}</p></div>}
  </div>
  </section>
  <div className="scenario-step-fields">
   {parameters.length>0&&<section className="scenario-parameter-panel" aria-label={t('scenarios:editor.stepParametersConfig')}><header className="scenario-parameter-heading"><Settings2 size={14}/><strong>{t('scenarios:editor.stepParameters')}</strong></header><div className="scenario-parameter-grid">{parameters.map(renderField)}</div></section>}
   {comparisons.map(renderField)}
  </div>
  {compact&&<Details stateId="scenario-editor:details:3" className="scenario-advanced-panel" keepMounted summary={<span className="scenario-advanced-title"><Settings2 size={14}/>{t('scenarios:editor.advanced')}</span>}><div className="scenario-advanced-fields"><DraftInput stateId="step-id" label={t('scenarios:editor.stepId')} value={step.id} commit={rename} validate={id=>/^[A-Za-z0-9_.-]{1,128}$/.test(id)?undefined:t('scenarios:editor.invalidId')} hint={t('scenarios:editor.idHint')}/></div></Details>}
  {(step.type==='loop'||step.type==='periodic')&&<p className="hint">{compact?t('scenarios:editor.childrenCompact'):t('scenarios:editor.childrenHint')}</p>}
 </>;
}

function ScenarioEditorContent({value,onChange,label,filename,readOnly=false,onPendingChange,fill=false,compact:compactMode,settingsContent,defaultStep=false,headingStart,headingActions}:{value:string;fill?:boolean;compact?:boolean;onChange:(value:string)=>void;label:string;filename?:string;readOnly?:boolean;onPendingChange?:(pending:boolean)=>void;settingsContent?:ReactNode;defaultStep?:boolean;headingStart?:ReactNode;headingActions?:ReactNode}){
 useWorkbenchTranslation();
 const compact=compactMode??settingsContent!==undefined;
 const modes=[['visual',t('scenarios:editor.visual')],['json',t('scenarios:editor.source')]] as const;
 const scene=useMemo(()=>readVisualScenario(value),[value]);
 const [mode,setMode]=useViewState<'visual'|'json'>('mode','visual'),[selected,setSelected]=useViewState<string|undefined>('step',()=>defaultStep&&scene.steps[0]?pathKey(scene.steps[0].path):undefined),[newType,setNewType]=useViewState('newType',()=>scene.steps.length?'send':'connect'),[error,setError]=useState<string|Error>(''),[epoch,setEpoch]=useViewState('epoch',0),[pendingFields,setPendingFields]=useState<Record<string,PendingField>>({});
 const [stepWidth,setStepWidth]=useViewState('stepWidth',240);
 const [messageLayout,setMessageLayout]=useViewState<MessageLayout>('messageLayout','stacked'),[messageWidth,setMessageWidth]=useViewState<number|undefined>('messageWidth',undefined);
 const [bindingsLayout,setBindingsLayout]=useViewState<MessageLayout>('bindingsLayout','stacked'),[bindingsWidth,setBindingsWidth]=useViewState<number|undefined>('bindingsWidth',undefined);
 const [deleting,setDeleting]=useState(false);
 const step=scene.steps.find(step=>pathKey(step.path)===selected),blocked=Object.keys(pendingFields).length>0;
 const pendingNotices=Object.values(pendingFields).filter(field=>!field.inline);
 const history=useViewRef<{past:string[];future:string[];last:string}>('history',{past:[],future:[],last:value});
 const [,refreshHistory]=useState(0);
 useEffect(()=>{if(history.current.last!==value)history.current={past:[],future:[],last:value};},[value]);
 const pending=useCallback((key:string,problem:string|Error|undefined,inline=false)=>setPendingFields(previous=>{
  if(problem?previous[key]?.problem===problem&&previous[key]?.inline===inline:!previous[key])return previous;const next={...previous};if(problem)next[key]={problem,inline};else delete next[key];return next;
 }),[]);
 const pendingCallback=useRef(onPendingChange);pendingCallback.current=onPendingChange;
 useEffect(()=>{pendingCallback.current?.(blocked);},[blocked]);useEffect(()=>()=>pendingCallback.current?.(false),[]);
 const commit=(next:string)=>{if(readOnly||next===value)return;const h=history.current;h.past.push(value);while(h.past.length>20||h.past.length>1&&h.past.reduce((sum,item)=>sum+item.length,0)>2*1024*1024)h.past.shift();h.future=[];h.last=next;onChange(next);setDeleting(false);};
 const work=(action:()=>void)=>{if(readOnly)return;if(blocked){setError(new LocalizedError('scenarios:editor.finishInput'));return;}try{action();setError('');}catch(error){setError(error instanceof Error?error:String(error));}};
 const patch=(path:JsonPath,raw:string|undefined)=>commit(patchScenario(value,path,raw));
 const select=(key:string|undefined)=>{if(blocked){setError(new LocalizedError('scenarios:editor.finishBeforeSwitch'));return;}setSelected(key);setDeleting(false);setError('');};
 const applyMove=(source:JsonPath,parent:JsonPath,index:number)=>work(()=>{const next=moveScenarioStep(value,source,parent,index);commit(next.text);setSelected(pathKey(next.path));});
 const drag=useScenarioStepDrag({text:value,disabled:readOnly||blocked||mode!=='visual'||Boolean(scene.issue),onMove:applyMove,onError:setError});
 const stepLabels=new Map(scene.steps.map(item=>[pathKey(item.path),scenarioStepLabel(item)]));
 const containers=[{key:pathKey(['steps']),path:['steps'] as JsonPath,title:t('scenarios:editor.rootEnd'),description:t('scenarios:editor.rootDescription'),type:'root'},
  ...scene.steps.filter(item=>['loop','periodic'].includes(item.type)&&(!step||!(item.path.length>=step.path.length&&step.path.every((part,i)=>part===item.path[i])))).map(item=>({
   key:pathKey([...item.path,'steps']),path:[...item.path,'steps'],title:t('scenarios:editor.childEnd',{title:scenarioStepTitle(item)}),type:item.type,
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
 return <section ref={drag.rootRef} className={`scenario-editor ${compact?'scenario-editor-document':''} ${drag.source?'is-dragging':''}`} aria-label={t('scenarios:editor.editorLabel',{label:label})} style={{'--scenario-step-width':`${stepWidth}px`} as CSSProperties}>
  {drag.source&&createPortal(<div ref={drag.previewRef} className="scenario-drag-preview" role="status"><GripVertical size={16}/><div><strong>{drag.source.label}</strong><small>{drag.hint}</small></div></div>,drag.rootRef.current!.ownerDocument.body)}
  <ProjectToolTabs stateId="scenario-mode" label={t('scenarios:editor.modeLabel',{label:label})} tabs={modes} active={mode} headingStart={headingStart} onSelect={mode=>{if(blocked){setError(new LocalizedError('scenarios:editor.pendingInput'));return;}setMode(mode);setError('');}} context={<div className="scenario-editor-actions">{readOnly?<Chip size="sm" variant="soft">{t('scenarios:editor.pinnedReadonly')}</Chip>:<><Button variant="ghost" isIconOnly aria-label={t('scenarios:editor.undo')} isDisabled={!history.current.past.length||blocked} onPress={()=>undo()}><Undo2 size={14}/></Button><Button variant="ghost" isIconOnly aria-label={t('scenarios:editor.redo')} isDisabled={!history.current.future.length||blocked} onPress={()=>undo(true)}><Redo2 size={14}/></Button></>}{headingActions}</div>}>
   {error&&<InlineAlert status="warning" role="alert" className="scenario-editor-notice" title={t('scenarios:editor.editIncomplete')}>{errorMessage(error)}</InlineAlert>}
   {pendingNotices.length>0&&<InlineAlert status="warning" role="alert" className="scenario-editor-notice" title={t('scenarios:editor.pendingCount',{count:pendingNotices.length})} actions={<Button tone="warning" onPress={()=>{setPendingFields({});setEpoch(value=>value+1);setError('');}}>{t('scenarios:editor.restoreInput')}</Button>}>{errorMessage(pendingNotices[0].problem)}</InlineAlert>}
   {mode==='json'?<CodeEditor stateId="scenario-editor:codeeditor:4" fill={fill} label={label} filename={filename} readOnly={readOnly} value={value} onChange={commit} rows={24}/>:scene.issue?<div className="scenario-visual-unavailable"><Braces size={25}/><h3>{t('scenarios:editor.unavailable')}</h3><p>{scene.issue}</p><Button className="primary" onPress={()=>setMode('json')}>{t('scenarios:editor.openJson')}</Button><p className="hint">{t('scenarios:editor.sourcePreserved')}</p></div>:<EditingContext.Provider value={{text:value,scene,readOnly,compact,messageView:{layout:messageLayout,width:messageWidth,setLayout:setMessageLayout,setWidth:setMessageWidth},bindingsView:{layout:bindingsLayout,width:bindingsWidth,setLayout:setBindingsLayout,setWidth:setBindingsWidth},patch,syncFragment:(kind,path,raw)=>commit((kind==='message'?patchScenarioMessage:kind==='bindings'?patchScenarioBindings:patchScenarioValue)(value,path,raw)),pending}}><ViewStateScope name={`step:${selected??'settings'}:${epoch}`}>
    <div className="scenario-builder-layout"><aside className="scenario-step-sidebar" aria-label={t('scenarios:editor.composition')}>
     <div className="scenario-step-list-heading"><strong><Layers3 size={15}/>{t('scenarios:editor.executionSteps')}<span className="muted">{formatNumber(scene.steps.length)}</span></strong>{!compact&&<Chip size="sm" variant="soft" color="accent">{t('scenarios:editor.stepCount',{count:scene.steps.length})}</Chip>}{compact&&!readOnly&&<Dropdown><Button variant="ghost" isIconOnly aria-label={step&&['loop','periodic'].includes(step.type)?t('scenarios:editor.addChild'):step?t('scenarios:editor.addAfter'):t('scenarios:editor.addStep')} title={step&&['loop','periodic'].includes(step.type)?t('scenarios:editor.addChild'):step?t('scenarios:editor.addAfter'):t('scenarios:editor.addStep')} isDisabled={blocked}><Plus size={16}/></Button><Dropdown.Popover placement="bottom start"><Dropdown.Menu className="scenario-step-menu" aria-label={t('scenarios:editor.chooseStep')} onAction={key=>add(String(key))}>{stepGroups.map(([title,types])=><Dropdown.Section key={title} aria-label={t(`scenarios:groups.${title}`)}><Header>{t(`scenarios:groups.${title}`)}</Header>{types.map(type=>{const item=stepDefinitions.find(item=>item.type===type)!;return <Dropdown.Item key={item.type} id={item.type} aria-label={item.title} textValue={item.title}><span className="scenario-step-menu-item"><StepIcon type={item.type}/><strong>{item.title}</strong><small>{item.description}</small></span></Dropdown.Item>;})}</Dropdown.Section>)}</Dropdown.Menu></Dropdown.Popover></Dropdown>}</div>
     <Button variant="ghost" className={`scenario-settings-button ${!step?'is-active':''}`} aria-pressed={!step} onPress={()=>select(undefined)}><Settings2 size={14}/>{compact?t('scenarios:editor.settings'):t('scenarios:editor.settingsVariables')}</Button>
     {!readOnly&&!compact&&<div className="scenario-add-step"><Select aria-label={t('scenarios:editor.newStepType')} value={newType} onValueChange={setNewType}>{stepDefinitions.map(item=><SelectOption key={item.type} value={item.type}>{item.title}</SelectOption>)}</Select><Button className="primary" isDisabled={blocked} onPress={()=>add()}><Plus size={14}/>{t('scenarios:editor.addStep')}</Button><small className="hint">{step?['loop','periodic'].includes(step.type)?t('scenarios:editor.addChildNamed',{label:scenarioStepLabel(step)}):t('scenarios:editor.insertAfter',{label:scenarioStepLabel(step)}):t('scenarios:editor.addRoot')}</small></div>}
     <div className="scenario-step-list" aria-label={t('scenarios:editor.order')}>{scene.steps.map(item=>{const key=pathKey(item.path),active=step?.path===item.path;return <div key={key} className="scenario-step-item" style={{paddingInlineStart:`${Math.min(item.depth,8)*14}px`}}>
      <div className={`scenario-step-row ${active?'is-active':''} ${drag.source&&pathKey(drag.source.path)===key?'is-drag-source':''} ${drag.target?.key===key?`is-drop-${drag.target.edge}`:''}`} {...drag.dropProps(key,item.parent,item.index,scenarioStepLabel(item),true)}>
       {!readOnly&&<span className="scenario-drag-handle" draggable={false} aria-disabled={blocked} title={t('scenarios:editor.dragHint')} aria-label={t('scenarios:editor.dragStep',{id:item.id})} onPointerDown={event=>drag.start(event,item.path,scenarioStepLabel(item))} onDragStart={event=>event.preventDefault()}><GripVertical size={14}/></span>}
       <button type="button" className="scenario-step-select" aria-label={t('scenarios:editor.editStep',{id:item.id})} aria-pressed={active} onClick={()=>select(key)}><span><span className="scenario-step-number">{item.index+1}</span>{compact&&<StepIcon type={item.type}/>}<span className="scenario-step-title" title={scenarioStepTitle(item)}>{scenarioStepTitle(item)}</span></span><small title={compact?scenarioStepSummary(value,item):item.id}>{compact?scenarioStepSummary(value,item):item.id}</small></button>
       {['loop','periodic'].includes(item.type)&&<Chip size="sm" variant="soft" color="warning">{nodeAt(scene.root,[...item.path,'steps'])?.children?.length??0}</Chip>}
      </div>
      {!readOnly&&['loop','periodic'].includes(item.type)&&<div className={`scenario-container-drop ${drag.target?.key===`${key}:children`?'is-drop-target':''}`} {...drag.dropProps(`${key}:children`,[...item.path,'steps'],nodeAt(scene.root,[...item.path,'steps'])?.children?.length??0,t('scenarios:editor.childrenNamed',{label:scenarioStepLabel(item)}))}>{t('scenarios:editor.dropChild',{label:scenarioStepLabel(item)})}</div>}
     </div>})}{!scene.steps.length&&<p className="hint">{t('scenarios:editor.noSteps')}</p>}</div>
     {!readOnly&&<div className={`scenario-root-drop ${drag.target?.key==='root'?'is-drop-target':''}`} {...drag.dropProps('root',['steps'],nodeAt(scene.root,['steps'])?.children?.length??0,t('scenarios:editor.rootDropLabel'))}>{t('scenarios:editor.dropRoot')}</div>}
    </aside>{compact&&<EditorPaneResize label={t('scenarios:editor.listWidth')} value={stepWidth} onChange={setStepWidth} initial={240}/>}<section className="scenario-step-detail" aria-label={step?t('scenarios:editor.parametersFor',{id:step.id}):t('scenarios:editor.settings')} key={`${selected??'settings'}:${epoch}`}>
     {step?<>
      {!readOnly&&<div className="scenario-step-actions">
       <Button isDisabled={step.index===0||blocked} aria-label={t('scenarios:editor.moveUpLabel')} onPress={()=>applyMove(step.path,step.parent,step.index-1)}><ArrowUp size={14}/>{t('scenarios:editor.moveUp')}</Button>
       <Button isDisabled={step.index>=(nodeAt(scene.root,step.parent)?.children?.length??0)-1||blocked} aria-label={t('scenarios:editor.moveDownLabel')} onPress={()=>applyMove(step.path,step.parent,step.index+2)}><ArrowDown size={14}/>{t('scenarios:editor.moveDown')}</Button>
       <Dropdown><Button isDisabled={blocked||containers.every(container=>container.atEnd)} aria-label={t('scenarios:editor.moveToLabel')} title={t('scenarios:editor.moveToHint')}><CornerDownRight size={14}/>{t('scenarios:editor.moveTo')}<ChevronDown size={12}/></Button>
        <Dropdown.Popover placement="bottom start"><Dropdown.Menu className="scenario-move-menu" aria-label={t('scenarios:editor.moveToLabel')} onAction={key=>{const container=containers.find(item=>item.key===key);if(container&&!container.atEnd)applyMove(step.path,container.path,nodeAt(scene.root,container.path)?.children?.length??0);}}>
         <Dropdown.Section><Header>{t('scenarios:editor.moveEnd')}</Header>{containers.map(container=><Dropdown.Item key={container.key} id={container.key} textValue={`${container.title} ${container.description}`} isDisabled={container.atEnd}>
          <span className="scenario-move-menu-item">{container.type==='root'?<Layers3 size={14} aria-hidden="true"/>:<StepIcon type={container.type}/>}<strong>{container.title}</strong><small>{container.description}{container.atEnd?t('scenarios:editor.atEnd'):pathKey(step.parent)===container.key?t('scenarios:editor.currentSequence'):''}</small></span>
         </Dropdown.Item>)}</Dropdown.Section>
        </Dropdown.Menu></Dropdown.Popover>
       </Dropdown>
       <Button isDisabled={blocked} onPress={()=>work(()=>{const next=duplicateScenarioStep(value,step.path);commit(next.text);setSelected(pathKey(next.path));})}><Copy size={13}/>{t('scenarios:editor.copyStep')}</Button>
       <Button variant="ghost" tone="danger" isDisabled={blocked} onPress={()=>setDeleting(value=>!value)}><Trash2 size={13}/>{t('scenarios:editor.deleteStep')}</Button>
      </div>}
      {deleting&&<InlineAlert status="warning" role="alert" className="scenario-editor-notice" title={t('scenarios:editor.deleteNamed',{label:scenarioStepLabel(step),children:['loop','periodic'].includes(step.type)?t('scenarios:editor.andChildren'):''})} actions={<><Button className="danger" onPress={()=>work(()=>{commit(deleteScenarioStep(value,step.path));setSelected(undefined);})}>{t('scenarios:editor.confirmDelete')}</Button><Button onPress={()=>setDeleting(false)}>{t('scenarios:editor.keepStep')}</Button></>}>{t('scenarios:editor.recheckRequests')}</InlineAlert>}
      <StepForm step={step} rename={id=>commit(renameScenarioStep(value,step.path,id))}/>
     </>:<ScenarioSettings settingsContent={settingsContent}/>}
    </section></div>
   </ViewStateScope></EditingContext.Provider>}
  </ProjectToolTabs>
 </section>;
}

export function ScenarioEditor(props:ComponentProps<typeof ScenarioEditorContent>){
 useWorkbenchTranslation();return <ViewStateScope name={`scene:${props.filename??'document'}`}><ScenarioEditorContent {...props}/></ViewStateScope>;}

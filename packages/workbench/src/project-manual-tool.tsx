import {Spinner} from '@heroui/react/spinner';
import {InlineAlert} from './inline-alert';
import {Card} from '@heroui/react/card';
import {Details} from './ui';
import {manualInteractions} from './manual-interaction';
import {record,word} from './monitor-presenters';
import {formatDateTime} from './display-time';
import {Chip} from '@heroui/react/chip';
import {TextField} from '@heroui/react/textfield';
import {InputGroup} from '@heroui/react/input-group';
import {ArrowRight,FileCode2,LayoutTemplate,Send} from 'lucide-react';
import {useCallback,useEffect,useId,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {useViewState} from './view-state';
import {Button,Checkbox,Select,SelectOption} from './ui';
import {FieldHelp,FieldHelpLabel} from './field-help';
import {JsonEditor,JsonView,type Perform} from './components';
import type {ProjectAdapter} from './project-contracts';
import {MonitorFact,ToolDataView,ValueDetails,type DataViewMode} from './project-data-view';
import {initialPosition,manualDraft,manualTemplate,type ManualTemplate,type PositionDraft} from './monitor-presenters';
import {formatJsonText} from './code-editor-utils';
import './project-manual-tool.css';

const names:Record<string,string>={heartbeat:'0x0002 终端心跳',position:'0x0200 位置上报',batchLocation:'0x0704 批量位置上报'};
const positionFields:readonly {key:keyof PositionDraft;label:string;unit:string;help:string}[]=[
 {key:'latitude',label:'北纬',unit:'°',help:'0～90 度，最多 6 位小数。模板使用北纬。'},
 {key:'longitude',label:'东经',unit:'°',help:'0～180 度，最多 6 位小数。模板使用东经。'},
 {key:'speed',label:'速度',unit:'km/h',help:'0～6553.5 km/h，最多 1 位小数，编码时换算为 0.1 km/h。'},
 {key:'altitude',label:'海拔',unit:'m',help:'0～65535 米，填写整数。'},
 {key:'direction',label:'方向',unit:'°',help:'0～359 度，填写整数。0 表示正北，90 表示正东。'},
];
export function ManualTool({adapter,runId,terminalId,version,canSend,send,setSend,isRaw,setIsRaw,view,setView,perform}:{adapter:ProjectAdapter;runId:string;terminalId:string;version:unknown;canSend:boolean;send:string;setSend:(value:string)=>void;isRaw:boolean;setIsRaw:(value:boolean)=>void;view:DataViewMode;setView:(mode:DataViewMode)=>void;perform:Perform}){
 const id=useId();
 const [template,setTemplate]=useViewState<ManualTemplate>('manualTemplate','heartbeat');
 const [fields,setFields]=useViewState<PositionDraft>('manualFields',initialPosition);
 const [loadedAt,setLoadedAt]=useViewState<number>('manualTemplateLoadedAt');
 const templateApplied=useMemo(()=>{
  if(view!=='visual'||isRaw||loadedAt===undefined)return false;
  try{return formatJsonText(send).trim()===formatJsonText(JSON.stringify(manualTemplate(template,fields,new Date(loadedAt)),null,2)).trim();}
  catch{return false;}
 },[view,isRaw,loadedAt,send,template,fields]);
 const draft=useMemo(()=>view==='visual'&&!isRaw?manualDraft(send):{value:null,type:'',error:null},[send,isRaw,view]);
 const templateMismatch=!isRaw&&!draft.error&&Boolean(draft.type)&&draft.type!==template;
 const draftFields=Object.fromEntries(Object.entries(record(draft.value)).filter(([key])=>key!=='type'));
 const interaction=useManualSend({adapter,runId,terminalId,send,isRaw});
 const result=<ManualInteractionResult interaction={interaction}/>;
 const raw=<div className="manual-send-content manual-raw-content"><div className="manual-raw-options"><div><Checkbox label="原始 Hex（保持输入字节）" checked={isRaw} onChange={selected=>{setIsRaw(selected);setSend(selected?'7E':'{"type":"heartbeat"}');}}>原始 Hex（保持输入字节）</Checkbox><FieldHelp label="发送格式"><p>结构化模式仅填写消息正文，消息头、号码和流水号由当前终端生成。</p><p>原始 Hex 模式填写完整线缆帧，保持输入字节，不重新编解码，也不自动关联应答。</p><p>切换可视化 / 原始 JSON 保留草稿；切换此开关会重置草稿为心跳正文或示例 Hex，请先保留需要的内容。</p></FieldHelp></div><span className="hint">{isRaw?'完整线缆帧，保持输入字节。':'仅填写消息正文，消息头由终端生成。'}切换开关会重置草稿。</span></div><JsonEditor label="手动报文" value={send} onChange={setSend} language={isRaw?'hex':'json'} fill/>{result}</div>;
 return <div className="monitor-manual-tool"><ToolDataView name="手动交互" view={view} onViewChange={setView} raw={raw} context={<Chip size="sm" variant="soft" color={isRaw?'warning':'accent'}>{isRaw?'原始 HEX':'结构化正文'}</Chip>}>
  <div className="manual-send-content"><div className="manual-send-layout">
   <Card className="manual-send-card" aria-label="常用报文模板"><Card.Header><div><Card.Title><LayoutTemplate size={15}/>常用报文模板</Card.Title><Card.Description>配置参数后，手动载入待发送草稿。</Card.Description></div><Button tone="warning" isDisabled={template==='batchLocation'&&version==='2011'} onPress={()=>void perform(async()=>{const time=Date.now(),body=manualTemplate(template,fields,new Date(time));setSend(JSON.stringify(body,null,2));setIsRaw(false);setLoadedAt(time);})}><ArrowRight size={14}/>载入模板（替换草稿）</Button></Card.Header>
    <Card.Content className="manual-template-fields">
     {!templateApplied&&<InlineAlert status="accent" title="先载入模板，再发送">选择模板、修改参数不会自动更新草稿。请点击上方“载入模板”，发送时以待发送草稿为准。</InlineAlert>}
     <div className="manual-template-field manual-template-message"><FieldHelpLabel label="消息模板" standalone htmlFor={`${id}-template`}><p>选择模板或修改参数不会改变待发送草稿。点击“载入模板”才替换草稿，不会立即发送。</p><p>0x0704 不适用于 2011 版本；批量模板生成 1 个位置点，更多位置点可在原始 JSON 中编辑。</p></FieldHelpLabel><Select id={`${id}-template`} variant="secondary" aria-label="手动消息模板" value={template} onValueChange={value=>setTemplate(value as ManualTemplate)}><SelectOption value="heartbeat">0x0002 终端心跳</SelectOption><SelectOption value="position">0x0200 位置上报</SelectOption><SelectOption value="batchLocation" disabled={version==='2011'}>0x0704 批量位置上报</SelectOption></Select></div>
     {template!=='heartbeat'&&positionFields.map(({key,label,unit,help})=><TextField key={key} fullWidth variant="secondary" className="manual-template-field" id={`${id}-${key}`} aria-label={`模板${label}（${unit}）`} value={fields[key]} onChange={text=>setFields(value=>({...value,[key]:text}))}><FieldHelpLabel label={label} standalone htmlFor={`${id}-${key}`}><p>{help}</p></FieldHelpLabel><InputGroup fullWidth><InputGroup.Input inputMode="decimal"/><InputGroup.Suffix>{unit}</InputGroup.Suffix></InputGroup></TextField>)}
     {template!=='heartbeat'&&<InlineAlert status="default" title="示例定位状态">已定位、北纬东经、无报警；终端时间取载入时的本地时间。{template==='batchLocation'&&'批量模板包含 1 个位置点。'}</InlineAlert>}
    </Card.Content>
   </Card>
   <Card className="manual-send-card manual-draft-card" aria-label="待发送草稿"><Card.Header><div><Card.Title><FileCode2 size={15}/>待发送草稿</Card.Title><Card.Description>发送时使用此处内容，与模板配置独立。</Card.Description></div><Button variant="secondary" tone="accent" onPress={()=>setView('json')}><FileCode2 size={14}/>{isRaw?'编辑原始 HEX':'编辑原始 JSON'}</Button></Card.Header>
    <Card.Content>{templateMismatch&&<InlineAlert status="warning" title="左侧模板与当前草稿不同">左侧选择了{names[template]}，当前仍将发送{names[draft.type]??draft.type}。如需使用左侧模板，请先点击“载入模板”。</InlineAlert>}<div className="manual-draft-message"><span className="hint">当前发送消息</span><Chip size="sm" variant="soft" color={isRaw||draft.error?'warning':'accent'}>{isRaw?'原始 HEX 字节':names[draft.type]??(draft.type||'未识别消息')}</Chip></div>
     {isRaw?<InlineAlert status="accent" title="当前是原始 HEX 草稿">请在原始数据视图检查完整字节。</InlineAlert>:draft.error?<InlineAlert status="warning" title="报文草稿需要修正">{draft.error}</InlineAlert>:draft.type==='heartbeat'&&!Object.keys(draftFields).length?<p className="hint manual-draft-empty">心跳消息不包含消息体字段，可直接发送。</p>:<ValueDetails value={draftFields}/>}
    </Card.Content>
   </Card>
  </div>{result}</div>
 </ToolDataView><footer className="manual-send-footer"><Button variant="primary" isDisabled={!terminalId||!canSend||interaction.state.pending} onPress={()=>void interaction.submit()}><Send size={14}/>{interaction.state.pending?'正在交互…':'发送到所选终端'}</Button><span className="hint">{!terminalId?'请先选择终端。':!canSend?'当前运行已停止，无法发送。':'仅发送到当前终端；本次结果在此查看，完整流量见上方收发列表。'}</span></footer></div>;
}

function useManualSend({adapter,runId,terminalId,send,isRaw}:{adapter:ProjectAdapter;runId:string;terminalId:string;send:string;isRaw:boolean}){
 const cache=useMemo(()=>manualInteractions(adapter),[adapter]);
 const key=cache.key(runId,terminalId);
 const read=useCallback(()=>cache.read(key),[cache,key]);
 const state=useSyncExternalStore(cache.subscribe,read,read);
 const [inputError,setInputError]=useState('');
 const resultElement=useRef<HTMLDivElement>(null),revealResult=useRef(false);
 useEffect(()=>{if(!revealResult.current)return;const frame=requestAnimationFrame(()=>resultElement.current?.scrollIntoView({block:'nearest'}));if(!state.pending)revealResult.current=false;return()=>cancelAnimationFrame(frame);},[state,inputError]);
 const submit=async()=>{
  setInputError('');revealResult.current=true;
  try{await cache.send({runId,terminalId,...(isRaw?{rawHex:send}:{body:JSON.parse(send)})});}
  catch(error){setInputError(error instanceof Error?error.message:String(error));}
 };
 return {state,inputError,resultElement,submit};
}

function ManualInteractionResult({interaction}:{interaction:ReturnType<typeof useManualSend>}){
 const {state,inputError,resultElement}=interaction;
 const result=record(state.result),response=record(result.response),error=record(result.error);
 const outcomes:Record<string,[string,'success'|'danger'|'warning'|'default']>={success:['应答成功','success'],failed:['交互失败','danger'],timeout:['等待应答超时','warning'],cancelled:['已取消','default'],sent:['已发送','success']};
 const outcome=outcomes[word(result.state)]??['尚未发送','default'];
 if(!state.pending&&!state.result&&!state.error&&!inputError)return null;
 return <Card ref={resultElement} className="manual-send-card manual-interaction-result" aria-label="本次手动交互">
  <Card.Header><Card.Title>本次手动交互</Card.Title><Chip size="sm" variant="soft" color={inputError||state.error?'danger':state.pending?'accent':outcome[1]}>{inputError||state.error?'未完成发送':state.pending?'执行中':outcome[0]}</Chip></Card.Header>
  <Card.Content>
   {state.pending?<InlineAlert status="accent" role="status" title="正在发送并等待关联应答" indicator={<Spinner size="sm"/>}>切换终端或标签页不会停止协议执行。</InlineAlert>:inputError||state.error?<InlineAlert status="danger" role="alert" title="本次发送未完成">{inputError||state.error}</InlineAlert>:<>
    <dl className="monitor-fact-grid"><MonitorFact title="终端" tone="accent">{word(result.phoneNumber)}</MonitorFact><MonitorFact title="发送时间" tone="time">{formatDateTime(word(result.sentAt))}</MonitorFact>{result.serialNumber!==undefined&&<MonitorFact title="发送流水号" tone="accent">{String(result.serialNumber)}</MonitorFact>}{response.elapsedMicros!==undefined&&<MonitorFact title="应答耗时" tone="time">{(Number(response.elapsedMicros)/1000).toFixed(3)} ms</MonitorFact>}</dl>
    {result.state==='sent'&&<InlineAlert status="success" title="发送完成">{result.raw?'原始字节已写入连接，不自动关联或判定服务端应答；可在实时收发中查看后续报文。':'此消息无需等待协议应答，已完成发送。'}</InlineAlert>}
    {result.state==='success'&&<InlineAlert status="success" title="服务端应答成功">服务端应答已由执行端按请求、连接代次和流水号关联，结果为成功。</InlineAlert>}
    {error.message&&<InlineAlert status={error.category==='timeout'?'warning':'danger'} role="status" title={error.category==='timeout'?'等待应答超时':'本次交互未成功'}>{error.category==='businessFailure'?`服务端拒绝了本次请求（结果码 ${String(record(record(response.body).data).result??'未知')}）。`:error.category==='timeout'?'在配置的等待时间内未收到匹配应答。':word(error.message)}</InlineAlert>}
    {response.body!=null&&<section><h4>本次关联应答</h4><ValueDetails value={response.body}/></section>}
    {response.payloadOmitted===true&&<InlineAlert status="default" title="应答正文已省略">应答正文较大，已省略详情；关联结果和累计指标不受影响。</InlineAlert>}
    <Details summary="查看交互详情"><JsonView label="本次交互原始数据" value={state.result!}/></Details>
   </>}
  </Card.Content>
 </Card>;
}

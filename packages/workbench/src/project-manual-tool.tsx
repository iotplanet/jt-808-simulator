import {Spinner} from '@heroui/react/spinner';
import {InlineAlert} from './inline-alert';
import {Card} from '@heroui/react/card';
import {Details} from './ui';
import {manualInteractions} from './manual-interaction';
import {record,word} from './monitor-presenters';
import {formatDateTime} from './display-time';
import {Chip} from '@heroui/react/chip';
import {useCallback,useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {Button,Checkbox,Input,Label,Select,SelectOption} from './ui';
import {JsonEditor,JsonView,type Perform} from './components';
import type {ProjectAdapter} from './project-contracts';
import {MonitorFact,ToolDataView,ValueDetails,type DataViewMode} from './project-data-view';
import {initialPosition,manualDraft,manualTemplate,type ManualTemplate,type PositionDraft} from './monitor-presenters';

const names:Record<string,string>={heartbeat:'0x0002 终端心跳',position:'0x0200 位置上报',batchLocation:'0x0704 批量位置上报'};
export function ManualTool({adapter,runId,terminalId,version,canSend,send,setSend,isRaw,setIsRaw,view,setView,perform}:{adapter:ProjectAdapter;runId:string;terminalId:string;version:unknown;canSend:boolean;send:string;setSend:(value:string)=>void;isRaw:boolean;setIsRaw:(value:boolean)=>void;view:DataViewMode;setView:(mode:DataViewMode)=>void;perform:Perform}){
 const [template,setTemplate]=useState<ManualTemplate>('heartbeat');
 const [fields,setFields]=useState<PositionDraft>(initialPosition);
 const draft=useMemo(()=>view==='visual'&&!isRaw?manualDraft(send):{value:null,type:'',error:null},[send,isRaw,view]);
 const raw=<><div className="project-toolbar"><Checkbox label="原始 Hex（保持输入字节）" checked={isRaw} onChange={selected=>{setIsRaw(selected);setSend(selected?'7E':'{"type":"heartbeat"}');}}>原始 Hex（保持输入字节）</Checkbox><span className="hint">{isRaw?'输入完整线缆帧，字节直接发送，不重新编解码。':'仅填写消息正文；消息头、号码和流水号由当前终端生成。'}</span></div><JsonEditor label="手动报文" value={send} onChange={setSend} language={isRaw?'hex':'json'} rows={5}/></>;
 return <><ToolDataView name="手动交互" view={view} onViewChange={setView} raw={raw} context={<Chip size="sm" variant="soft" color={isRaw?'warning':'accent'}>{isRaw?'原始 HEX':'结构化正文'}</Chip>}>
  <p className="hint">载入常用模板后可直接发送。自定义字段、注册鉴权或畸形报文，请切换到原始 JSON 编辑；切换视图不会改写草稿。</p>
  <div className="monitor-manual-layout"><section><h3>常用报文模板</h3><div className="project-form-grid">
   <Label className="field-label">消息<Select aria-label="手动消息模板" value={template} onValueChange={value=>setTemplate(value as ManualTemplate)}><SelectOption value="heartbeat">0x0002 终端心跳</SelectOption><SelectOption value="position">0x0200 位置上报</SelectOption><SelectOption value="batchLocation" disabled={version==='2011'}>0x0704 批量位置上报</SelectOption></Select></Label>
   {template!=='heartbeat'&&(Object.entries({latitude:'北纬（°）',longitude:'东经（°）',speed:'速度（km/h）',altitude:'海拔（m）',direction:'方向（°）'}) as [keyof PositionDraft,string][]).map(([key,label])=><Label key={key} className="field-label">{label}<Input aria-label={`模板${label}`} inputMode="decimal" value={fields[key]} onChange={event=>setFields(value=>({...value,[key]:event.target.value}))}/></Label>)}
  </div>{template!=='heartbeat'&&<p className="hint">示例状态为已定位、北纬东经，无报警；终端时间取载入模板时的本地时间。批量模板包含 1 个位置点，更多位置点可在原始 JSON 中编辑。</p>}
  <Button tone="warning" isDisabled={template==='batchLocation'&&version==='2011'} onPress={()=>void perform(async()=>{setSend(JSON.stringify(manualTemplate(template,fields),null,2));setIsRaw(false);})}>载入模板（替换草稿）</Button>
  </section><section><h3>待发送草稿</h3><dl className="recording-facts"><MonitorFact title="消息类型" tone={isRaw?'warning':draft.error?'warning':'accent'}>{isRaw?'原始 HEX 字节':names[draft.type]??(draft.type||'未识别消息')}</MonitorFact></dl>
   {isRaw?<InlineAlert status="accent" title="当前是原始 HEX 草稿">请在原始数据视图检查完整字节。</InlineAlert>:draft.error?<InlineAlert status="warning" title="报文草稿需要修正">{draft.error}</InlineAlert>:<ValueDetails value={draft.value}/>}
   <Button variant="ghost" onPress={()=>setView('json')}>{isRaw?'编辑原始 HEX':'编辑原始 JSON'}</Button>
  </section></div>
 </ToolDataView><ManualSendAction {...{adapter,runId,terminalId,canSend,send,isRaw,perform}}/></>;
}

function ManualSendAction({adapter,runId,terminalId,canSend,send,isRaw}:{adapter:ProjectAdapter;runId:string;terminalId:string;canSend:boolean;send:string;isRaw:boolean;perform:Perform}){
 const cache=useMemo(()=>manualInteractions(adapter),[adapter]);
 const key=cache.key(runId,terminalId);
 const read=useCallback(()=>cache.read(key),[cache,key]);
 const state=useSyncExternalStore(cache.subscribe,read,read);
 const [inputError,setInputError]=useState('');
 const resultElement=useRef<HTMLDivElement>(null),revealResult=useRef(false);
 useEffect(()=>{if(!revealResult.current)return;const frame=requestAnimationFrame(()=>resultElement.current?.scrollIntoView({block:'nearest'}));if(!state.pending)revealResult.current=false;return()=>cancelAnimationFrame(frame);},[state]);
 const submit=async()=>{
  setInputError('');revealResult.current=true;
  try{await cache.send({runId,terminalId,...(isRaw?{rawHex:send}:{body:JSON.parse(send)})});}
  catch(error){setInputError(error instanceof Error?error.message:String(error));}
 };
 const result=record(state.result),response=record(result.response),error=record(result.error);
 const outcomes:Record<string,[string,'success'|'danger'|'warning'|'default']>={success:['应答成功','success'],failed:['交互失败','danger'],timeout:['等待应答超时','warning'],cancelled:['已取消','default'],sent:['已发送','success']};
 const outcome=outcomes[word(result.state)]??['尚未发送','default'];
 return <><div className="project-toolbar monitor-send-action"><Button variant="primary" isDisabled={!terminalId||!canSend||state.pending} onPress={()=>void submit()}>{state.pending?'正在交互…':'发送到所选终端'}</Button><span className="hint">{!terminalId?'请先选择终端。':!canSend?'当前运行已停止，无法发送。':'发送后在下方查看本次结果；完整流量仍在上方实时收发中展示。'}</span></div>
 {(state.pending||state.result||state.error||inputError)&&<Card ref={resultElement} className="manual-interaction-result" variant="secondary" aria-label="本次手动交互">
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
 </Card>}
 </>;
}

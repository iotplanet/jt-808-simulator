import {Chip} from '@heroui/react/chip';
import {useMemo,useState} from 'react';
import {Button,Checkbox,Input,Label,Select,SelectOption} from './ui';
import {JsonEditor,type Perform} from './components';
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
   {isRaw?<p className="hint">当前是原始 HEX 草稿。请在原始数据视图检查完整字节。</p>:draft.error?<p className="warning">{draft.error}</p>:<ValueDetails value={draft.value}/>}
   <Button variant="ghost" onPress={()=>setView('json')}>{isRaw?'编辑原始 HEX':'编辑原始 JSON'}</Button>
  </section></div>
 </ToolDataView><ManualSendAction {...{adapter,runId,terminalId,canSend,send,isRaw,perform}}/></>;
}

function ManualSendAction({adapter,runId,terminalId,canSend,send,isRaw,perform}:{adapter:ProjectAdapter;runId:string;terminalId:string;canSend:boolean;send:string;isRaw:boolean;perform:Perform}){
 return <div className="project-toolbar monitor-send-action"><Button className="primary" isDisabled={!terminalId||!canSend} onPress={()=>void perform(()=>adapter.call('runSend',{runId,terminalId,...(isRaw?{rawHex:send}:{body:JSON.parse(send)})}),'发送已提交，收发结果在当前终端中查看。')}>发送到所选终端</Button><span className="hint">{!terminalId?'请先选择终端。':!canSend?'当前运行已停止，无法发送。':'发送当前草稿；实际收发和应答请看上方终端监控。'}</span></div>;
}

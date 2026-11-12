import {InlineAlert} from './inline-alert';
import {lazy,Suspense,useMemo} from 'react';
import type {ReactNode} from 'react';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {Alert} from '@heroui/react/alert';
import {TextField} from '@heroui/react/textfield';
import {InputGroup} from '@heroui/react/input-group';
import {FieldError} from '@heroui/react/field-error';
import {RadioGroup} from '@heroui/react/radio-group';
import {Radio} from '@heroui/react/radio';
import {ArrowRight,Boxes,Braces,Info,Network,RotateCcw,Shuffle} from 'lucide-react';
import {Button,Label} from './ui';
import {CodeEditor} from './code-editor';
import {DurationField} from './duration-field';
import {FieldHelpLabel} from './field-help';
import {UnitSuffix} from './unit-suffix';
import {ProjectToolTabs} from './project-tool-tabs';
import {useViewState} from './view-state';
import {parseQuantity,readQuantity,retentionByteUnits,type RetentionField,type QuantityDraft} from './retention-input';
import {advancedFieldKey,advancedJsonKeys,advancedSource,editAdvancedField,editAdvancedJson,generationDefaults,hasAdvancedFormError,inspectAdvanced,limitDefaults,type AdvancedSection} from './advanced-settings-model';
import type {ProjectDraft} from './project-state';
import './project-advanced-settings.css';

const DateTimePicker=lazy(()=>import('./date-time-picker').then(module=>({default:module.DateTimePicker})));
const editingModes=[['form','可视化配置'],['json','JSON 高级编辑']] as const;
type LimitKey=Exclude<keyof typeof limitDefaults,'reconnectAttempts'>;
type FieldDefinition={label:string;kind:'duration'|'number'|'bytes';hint:string;note:string;minimum?:number;maximum?:number;unit?:string};
const fields:Record<LimitKey,FieldDefinition>={
 connectTimeout:{label:'连接超时',kind:'duration',hint:'建立连接与传输写入的等待上限。',note:'默认 5 s。目标不可达或写入迟迟不能完成时，结束本次操作；后续是否重连由“运行与恢复”决定。'},
 responseTimeout:{label:'应答超时',kind:'duration',hint:'请求发出后等待平台回复的时限。',note:'默认 5 s。连接正常但平台不回复也会超时；场景 wait 步骤还可有自己的等待时限。'},
 maxInflightRequests:{label:'待应答请求',kind:'number',unit:'个',hint:'每个终端同时等待应答的请求数量上限。',note:'默认 32。用于限制请求积压，不是模拟终端总数；达到上限时新请求可能被拒绝。'},
 businessRetries:{label:'报文重试',kind:'number',unit:'次',minimum:0,hint:'请求应答超时后，再次发送报文的次数。',note:'默认 0，不自动重发。重发可能使平台收到重复业务消息，请结合服务端去重行为设置；它不控制断线重连。'},
 initialBackoff:{label:'初始退避',kind:'duration',hint:'第一次重连前等待的基础时间。',note:'默认 1 s，后续按次数逐步增加到最大退避；项目运行还会加入少量抖动，避免全部终端同时重连。'},
 maxBackoff:{label:'最大退避',kind:'duration',hint:'重连基础等待间隔的上限。',note:'默认 30 s，不能小于初始退避。这是等待间隔，不是重连次数或连接超时。'},
 shutdownGrace:{label:'停止等待',kind:'duration',hint:'停止终端时，等待正常收尾的时间。',note:'默认 5 s，超过后终止剩余任务；它不延长项目的配置运行时长。'},
 maxBodyBytesPerFrame:{label:'分包阈值',kind:'bytes',maximum:1023,hint:'每个发送分包最多携带的消息体字节数。',note:'范围为 1～1023 B，默认 1023 B。调小可测试平台分包重组；仅影响结构化发送，原始 Hex 不会被自动拆包或修复。'},
 maxWireFrameBytes:{label:'接收帧上限',kind:'bytes',minimum:3,hint:'接收单帧原始报文的最大字节数。',note:'默认 4 KiB，包括报文帧的线缆数据。过小会拒绝原本有效的长帧，过大则允许更大的接收缓冲。'},
 maxReassembledBytes:{label:'重组容量',kind:'bytes',hint:'一条完整分包消息重组后的容量上限。',note:'默认 4 MiB。限制每条消息的重组内存，不是磁盘存储预算。'},
 maxReassemblyGroups:{label:'重组组数',kind:'number',unit:'组',hint:'每个终端同时等待重组的消息组数。',note:'默认 16。消息尚未收齐时占用一个组，避免大量未完成分包无限占用内存。'},
 reassemblyTimeout:{label:'重组超时',kind:'duration',hint:'等待剩余分包到来的时间上限。',note:'默认 30 s，超时后释放未完成的重组状态；这与等待业务应答的时限分别配置。'},
 eventRetention:{label:'事件记录',kind:'number',unit:'条',hint:'执行事件和步骤记录的保留数量预算。',note:'默认 10000，用于限制内存与报告体积；各层队列仍有独立上限，单终端事件队列最多 1024 条。不是磁盘报文保留天数，也不会清零累计业务计数。'},
 failureRetention:{label:'失败样本',kind:'number',unit:'条',hint:'报告与场景保留的失败样本数量预算。',note:'默认 1000。保留的是用于排查的样本；超过预算仍累计失败指标，不表示只有这些失败发生。'},
};
const help=(meaning:string,note:string)=><><p>{meaning}</p><p>{note}</p></>;

export function ProjectAdvancedSettings({draft,onChange,onExecution}:{draft:ProjectDraft;onChange:(draft:ProjectDraft)=>void;onExecution:()=>void}){
 const [mode,setMode]=useViewState<'form'|'json'>('advanced-editor-mode','form');
 const limitsText=advancedSource(draft,'limits'),generationText=advancedSource(draft,'generation');
 const limits=useMemo(()=>inspectAdvanced('limits',limitsText),[limitsText]),generation=useMemo(()=>inspectAdvanced('generation',generationText),[generationText]);
 const effectiveLimits={...limitDefaults,...(limits.value??draft.config.profile.limits)},effectiveGeneration={...generationDefaults,...(generation.value??draft.config.profile.generation)};
 const [lastSeed,setLastSeed]=useViewState('advanced-last-seed',()=>String(effectiveGeneration.seed??'0'));
 const [lastTime,setLastTime]=useViewState('advanced-last-time',()=>String(effectiveGeneration.fixedTime??''));
 const fieldError=(section:AdvancedSection,key:string)=>draft.editorErrors?.[advancedFieldKey(section,key)];
 const customSeed=effectiveGeneration.seed!==null||Boolean(fieldError('generation','seed')),fixedTime=effectiveGeneration.fixedTime!==null||Boolean(fieldError('generation','fixedTime'));
 const fieldText=(section:AdvancedSection,key:string,fallback:string)=>draft.editorText?.[advancedFieldKey(section,key)]??fallback;
 const edit=(section:AdvancedSection,key:string,input:string,raw:string|undefined,error?:string)=>onChange(editAdvancedField(draft,section,key,input,raw,error));
 const field=(key:LimitKey)=>{
  const definition=fields[key],error=fieldError('limits',key),value=effectiveLimits[key],tooltip=help(definition.hint,definition.note);
  if(definition.kind==='duration')return <div className="advanced-field-group" key={key}><DurationField className="advanced-field" label={definition.label} help={tooltip} value={fieldText('limits',key,String(value))} error={error} isDisabled={Boolean(limits.error)} onChange={text=>edit('limits',key,text,JSON.stringify(text))}/></div>;
  const quantity:RetentionField={label:definition.label,units:definition.kind==='bytes'?retentionByteUnits:[{value:definition.unit!,label:definition.unit!,factor:1}],minimum:definition.minimum??1,maximum:definition.maximum??4294967295,baseLabel:definition.kind==='bytes'?'字节':definition.unit!};
  const input=readQuantity(Number(value),draft.editorText?.[advancedFieldKey('limits',key)],quantity);
  const update=(next:QuantityDraft)=>{const parsed=parseQuantity(next,quantity);edit('limits',key,JSON.stringify(next),parsed.value===undefined?undefined:String(parsed.value),parsed.error);};
  return <TextField key={key} className="advanced-field" variant="secondary" value={input.amount} onChange={amount=>update({...input,amount})} isDisabled={Boolean(limits.error)} isInvalid={Boolean(error)}>
   <FieldHelpLabel label={definition.label}>{tooltip}</FieldHelpLabel><InputGroup fullWidth><InputGroup.Input inputMode={definition.kind==='bytes'?'decimal':'numeric'} maxLength={128}/><InputGroup.Suffix>{quantity.units.length>1?<UnitSuffix label={definition.label} unit={input.unit} units={quantity.units} onChange={unit=>update({...input,unit})} isDisabled={Boolean(limits.error)}/>:input.unit}</InputGroup.Suffix></InputGroup>{error&&<FieldError>{error}</FieldError>}
  </TextField>;
 };
 const textField=(key:'seed'|'timezone',label:string,meaning:string,note:string)=>{
  const value=fieldText('generation',key,String(effectiveGeneration[key]??'')),error=fieldError('generation',key);
  return <TextField className="advanced-field" variant="secondary" value={value} onChange={text=>{if(key==='seed')setLastSeed(text);edit('generation',key,text,JSON.stringify(text));}} isDisabled={Boolean(generation.error)} isInvalid={Boolean(error)}><FieldHelpLabel label={label}>{help(meaning,note)}</FieldHelpLabel><InputGroup fullWidth><InputGroup.Input inputMode={key==='seed'?'numeric':'text'} maxLength={128} placeholder={key==='timezone'?'+08:00':'0～18446744073709551615'}/></InputGroup>{error&&<FieldError>{error}</FieldError>}</TextField>;
 };
 const issue=(section:AdvancedSection)=>{
  const error=section==='limits'?limits.error:generation.error;
  return error?<Alert status="warning"><Alert.Indicator/><Alert.Content><Alert.Title>{advancedJsonKeys[section]} 需要修正</Alert.Title><Alert.Description>{error} 表单暂时显示上一次有效配置。</Alert.Description></Alert.Content><Button variant="secondary" onPress={()=>setMode('json')}>编辑 JSON</Button></Alert>:null;
 };
 const jsonCard=(section:AdvancedSection)=>{
  const pending=hasAdvancedFormError(draft,section),error=section==='limits'?limits.error:generation.error;
  return <Card key={section} className="advanced-json-card"><Card.Header><Card.Title><Braces size={16}/>{section==='limits'?'连接与执行参数':'数据生成参数'}</Card.Title><Card.Description>有效 JSON 自动同步表单；缺省字段使用默认值。</Card.Description></Card.Header><Card.Content>
   {pending&&<Alert status="warning"><Alert.Indicator/><Alert.Content><Alert.Title>此组表单有未完成输入</Alert.Title><Alert.Description>下方显示上一次有效 JSON。先修正表单后可继续编辑源码，避免覆盖未完成输入。</Alert.Description></Alert.Content><Button onPress={()=>setMode('form')}>返回表单</Button></Alert>}
   <CodeEditor label={advancedJsonKeys[section]} value={section==='limits'?limitsText:generationText} onChange={text=>onChange(editAdvancedJson(draft,section,text))} readOnly={pending} rows={section==='limits'?20:8}/>
   {error&&<Alert status="warning"><Alert.Indicator/><Alert.Content><Alert.Title>尚未写入配置</Alert.Title><Alert.Description>{error}</Alert.Description></Alert.Content></Alert>}
   {section==='limits'&&<p className="advanced-note">reconnectAttempts 为兼容 profile 的字段；项目运行使用“运行与恢复”的重连策略。未知字段会被拒绝，原文保持可编辑。</p>}
  </Card.Content></Card>;
 };
 return <section className="project-advanced-settings" aria-label="连接与生成设置">
  <ProjectToolTabs label="连接与生成编辑方式" tabs={editingModes} active={mode} onSelect={setMode} invalid={Object.keys(draft.editorErrors??{}).some(key=>key.startsWith('advanced.')||Object.values(advancedJsonKeys).some(name=>key===name))?[mode]:[]} headingStart={<span className="project-settings-description">设置终端通信边界与数据生成规则。</span>} context={<Chip size="sm" variant="soft">项目级配置</Chip>}>
   {mode==='json'?<div className="advanced-json-grid">{jsonCard('limits')}{jsonCard('generation')}</div>:<>
    {issue('limits')}{issue('generation')}
    <div className="advanced-settings-grid">
     <SettingsCard title="连接与应答" description="设置连接等待与请求积压边界。" icon={<Network size={17}/>} tone="accent" badge="终端通信"><div className="advanced-fields">{(['connectTimeout','responseTimeout','maxInflightRequests','businessRetries'] as const).map(field)}</div><p className="advanced-card-note"><Info size={14}/>报文重试可能产生重复消息；普通联调可保持默认值。</p></SettingsCard>
     <SettingsCard title="重连与收尾" description="控制重连节奏与停止等待。" icon={<RotateCcw size={17}/>} tone="warning" badge="连接恢复"><div className="advanced-fields">{(['initialBackoff','maxBackoff','shutdownGrace'] as const).map(field)}</div><div className="advanced-card-note"><Info size={14}/><span>当前项目：{draft.config.execution.reconnect.mode==='continuous'?'持续尝试重连':`最多重连 ${draft.config.execution.reconnect.attempts} 次`}。重连策略统一在“运行与恢复”配置。<Button variant="ghost" tone="accent" onPress={onExecution}>前往设置<ArrowRight size={13}/></Button></span></div></SettingsCard>
     <SettingsCard title="分包与执行缓存" description="限制单帧、重组与执行记录的容量。" icon={<Boxes size={17}/>} tone="accent" badge="容量边界"><div className="advanced-fields">{(['maxBodyBytesPerFrame','maxWireFrameBytes','maxReassembledBytes','maxReassemblyGroups','reassemblyTimeout','eventRetention','failureRetention'] as const).map(field)}</div><p className="advanced-card-note"><Info size={14}/>这些是执行缓冲与样本预算。磁盘报文、指标和历史的保留范围在“观测保留”配置。</p></SettingsCard>
     <SettingsCard title="数据生成" description="控制位置等生成数据的时间与随机序列。" icon={<Shuffle size={17}/>} tone="success" badge="复现测试">
      <div className="advanced-fields">
       <GenerationChoice label="时间起点" value={fixedTime?'fixed':'current'} options={[['current','运行时当前时间'],['fixed','固定起点']]} isDisabled={Boolean(generation.error)} help={help('为位置生成器指定起始时间；后续时间按场景中的步长递增。','它不冻结宿主时钟、不改变发送间隔，也不覆盖场景中手工填写的报文时间。')} onChange={mode=>{if(mode==='current'){if(effectiveGeneration.fixedTime)setLastTime(String(effectiveGeneration.fixedTime));edit('generation','fixedTime','','null');}else{const time=lastTime||new Date().toISOString();edit('generation','fixedTime',time,JSON.stringify(time));}}}/>
       {fixedTime&&<div className="advanced-fixed-time"><Suspense fallback={<p className="advanced-note">正在载入时间选择器…</p>}><DateTimePicker variant="secondary" label="固定起点" accessibleLabel="生成固定时间" help={help('生成数据的起始时刻，日历按本机时区显示。','协议时间再按下方的生成时区转换；原始时区偏移可在 JSON 中查看。打开日历不会改写原值。')} value={fieldText('generation','fixedTime',String(effectiveGeneration.fixedTime))} isDisabled={Boolean(generation.error)} onChange={time=>{if(time)setLastTime(time);edit('generation','fixedTime',time,JSON.stringify(time));}}/></Suspense>{fieldError('generation','fixedTime')&&<p className="advanced-input-error" role="alert">{fieldError('generation','fixedTime')}</p>}</div>}
       {textField('timezone','生成时区','生成协议日期时间使用的 UTC 偏移。','默认 +08:00，格式为 ±HH:MM。它不修改界面或操作系统时区；固定起点会先转换到该时区。')}
       <GenerationChoice label="随机种子" value={customSeed?'custom':'default'} options={[['default','默认种子'],['custom','指定种子']]} isDisabled={Boolean(generation.error)} help={help('控制位置随机扰动，可配合固定时间复现相同数据。','默认种子为 0，执行器还会结合终端号码产生各自的序列；未启用随机扰动的场景可能看不到差异。')} onChange={mode=>{if(mode==='default'){if(effectiveGeneration.seed!==null)setLastSeed(String(effectiveGeneration.seed));edit('generation','seed','','null');}else edit('generation','seed',lastSeed,JSON.stringify(lastSeed));}}/>
       {customSeed&&textField('seed','种子值','0～18446744073709551615 的十进制字符串。','保留前导零和大整数精度；相同种子、终端号码、时间与生成参数可重复生成相同数据。')}
      </div><p className="advanced-card-note"><Info size={14}/>默认使用运行时当前时间、种子 0、UTC+8。固定起点和种子便于复现；这里只影响场景的数据生成器。</p>
     </SettingsCard>
    </div>
   </>}
  </ProjectToolTabs>
  <InlineAlert status="accent" className="advanced-policy-note" title="新配置在下一次运行时生效">修改保存为新修订，活动运行继续使用接受时的快照。最终有效性由宿主预检确认。</InlineAlert>
 </section>;
}
function SettingsCard({title,description,icon,tone,badge,children}:{title:string;description:string;icon:ReactNode;tone:'accent'|'warning'|'success';badge:string;children:ReactNode}){
 return <Card variant="default" className="advanced-card" role="region" aria-label={title} data-tone={tone}><Card.Header className="advanced-card-heading"><div><Card.Title>{icon}{title}</Card.Title><Card.Description>{description}</Card.Description></div><Chip size="sm" variant="soft" color={tone}>{badge}</Chip></Card.Header><Card.Content>{children}</Card.Content></Card>;
}
function GenerationChoice({label,value,options,onChange,help,isDisabled}:{label:string;value:string;options:[string,string][];onChange:(value:string)=>void;help:ReactNode;isDisabled:boolean}){
 return <RadioGroup className="advanced-choice" variant="secondary" orientation="horizontal" value={value} onChange={onChange} isDisabled={isDisabled}><FieldHelpLabel label={label}>{help}</FieldHelpLabel><div className="advanced-choice-options">{options.map(([value,title])=><Radio key={value} value={value}><Radio.Content><Radio.Control><Radio.Indicator/></Radio.Control><Label>{title}</Label></Radio.Content></Radio>)}</div></RadioGroup>;
}

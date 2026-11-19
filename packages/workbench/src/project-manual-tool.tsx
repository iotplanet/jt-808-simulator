import {DiagnosticDetails} from './diagnostic-details';
import {hostError,type SimulatorError} from './contracts';
import {useWorkbenchTranslation} from './localization-react';
import {formatNumber,translate as t} from './localization.ts';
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

const names:Record<string,string>={get heartbeat(){return t('monitor:manual.heartbeat');},get position(){return t('monitor:manual.position');},get batchLocation(){return t('monitor:manual.batch');}};
const positionFields:readonly {key:keyof PositionDraft;label:string;unit:string;help:string}[]=[
 {key:'latitude',get label(){return t('monitor:manual.latitude');},unit:'°',get help(){return t('monitor:manual.latitudeHint');}},
 {key:'longitude',get label(){return t('monitor:manual.longitude');},unit:'°',get help(){return t('monitor:manual.longitudeHint');}},
 {key:'speed',get label(){return t('monitor:manual.speed');},unit:'km/h',get help(){return t('monitor:manual.speedHint');}},
 {key:'altitude',get label(){return t('monitor:manual.altitude');},unit:'m',get help(){return t('monitor:manual.altitudeHint');}},
 {key:'direction',get label(){return t('monitor:manual.direction');},unit:'°',get help(){return t('monitor:manual.directionHint');}},
];
export function ManualTool({adapter,runId,terminalId,version,canSend,send,setSend,isRaw,setIsRaw,view,setView,perform}:{adapter:ProjectAdapter;runId:string;terminalId:string;version:unknown;canSend:boolean;send:string;setSend:(value:string)=>void;isRaw:boolean;setIsRaw:(value:boolean)=>void;view:DataViewMode;setView:(mode:DataViewMode)=>void;perform:Perform}){
 useWorkbenchTranslation();
 const id=useId();
 const [template,setTemplate]=useViewState<ManualTemplate>('manualTemplate','heartbeat');
 const [fields,setFields]=useViewState<PositionDraft>('manualFields',initialPosition);
 const [loadedAt,setLoadedAt]=useViewState<number>('manualTemplateLoadedAt');
 const templateApplied=useMemo(()=>{
  if(view!=='visual'||isRaw||loadedAt===undefined)return false;
  try{return formatJsonText(send).trim()===formatJsonText(JSON.stringify(manualTemplate(template,fields,new Date(loadedAt)),null,2)).trim();}
  catch{return false;}
 },[view,isRaw,loadedAt,send,template,fields]);
 const draft=view==='visual'&&!isRaw?manualDraft(send):{value:null,type:'',error:null};
 const templateMismatch=!isRaw&&!draft.error&&Boolean(draft.type)&&draft.type!==template;
 const draftFields=Object.fromEntries(Object.entries(record(draft.value)).filter(([key])=>key!=='type'));
 const interaction=useManualSend({adapter,runId,terminalId,send,isRaw});
 const result=<ManualInteractionResult interaction={interaction}/>;
 const raw=<div className="manual-send-content manual-raw-content"><div className="manual-raw-options"><div><Checkbox label={t('monitor:manual.rawToggle')} checked={isRaw} onChange={selected=>{setIsRaw(selected);setSend(selected?'7E':'{"type":"heartbeat"}');}}>{t('monitor:manual.rawToggle')}</Checkbox><FieldHelp label={t('monitor:manual.format')}><p>{t('monitor:manual.structuredHint')}</p><p>{t('monitor:manual.rawHint')}</p><p>{t('monitor:manual.toggleHint')}</p></FieldHelp></div><span className="hint">{t(isRaw?'monitor:manual.rawSummary':'monitor:manual.structuredSummary')}</span></div><JsonEditor stateId="project-manual-tool:jsoneditor:1" label={t('monitor:manual.packet')} value={send} onChange={setSend} language={isRaw?'hex':'json'} fill/>{result}</div>;
 return <div className="monitor-manual-tool"><ToolDataView name={t('monitor:manual.interaction')} view={view} onViewChange={setView} raw={raw} context={<Chip size="sm" variant="soft" color={isRaw?'warning':'accent'}>{isRaw?t('monitor:manual.rawHex'):t('monitor:manual.structured')}</Chip>}>
  <div className="manual-send-content"><div className="manual-send-layout">
   <Card className="manual-send-card" aria-label={t('monitor:manual.templates')}><Card.Header><div><Card.Title><LayoutTemplate size={15}/>{t('monitor:manual.templates')}</Card.Title><Card.Description>{t('monitor:manual.configureHint')}</Card.Description></div><Button tone="warning" isDisabled={template==='batchLocation'&&version==='2011'} onPress={()=>void perform(async()=>{const time=Date.now(),body=manualTemplate(template,fields,new Date(time));setSend(JSON.stringify(body,null,2));setIsRaw(false);setLoadedAt(time);})}><ArrowRight size={14}/>{t('monitor:manual.load')}</Button></Card.Header>
    <Card.Content className="manual-template-fields">
     {!templateApplied&&<InlineAlert status="accent" title={t('monitor:manual.loadFirst')}>{t('monitor:manual.loadFirstHint')}</InlineAlert>}
     <div className="manual-template-field manual-template-message"><FieldHelpLabel label={t('monitor:manual.template')} standalone htmlFor={`${id}-template`}><p>{t('monitor:manual.templateHint')}</p><p>{t('monitor:manual.batchHint')}</p></FieldHelpLabel><Select id={`${id}-template`} variant="secondary" aria-label={t('monitor:manual.templateAccessible')} value={template} onValueChange={value=>setTemplate(value as ManualTemplate)}><SelectOption value="heartbeat">{t('monitor:manual.heartbeat')}</SelectOption><SelectOption value="position">{t('monitor:manual.position')}</SelectOption><SelectOption value="batchLocation" disabled={version==='2011'}>{t('monitor:manual.batch')}</SelectOption></Select></div>
     {template!=='heartbeat'&&positionFields.map(({key,label,unit,help})=><TextField key={key} fullWidth variant="secondary" className="manual-template-field" id={`${id}-${key}`} aria-label={t('monitor:manual.parameter',{label:label,unit:unit})} value={fields[key]} onChange={text=>setFields(value=>({...value,[key]:text}))}><FieldHelpLabel label={label} standalone htmlFor={`${id}-${key}`}><p>{help}</p></FieldHelpLabel><InputGroup fullWidth><InputGroup.Input inputMode="decimal"/><InputGroup.Suffix>{unit}</InputGroup.Suffix></InputGroup></TextField>)}
     {template!=='heartbeat'&&<InlineAlert status="default" title={t('monitor:manual.sampleStatus')}>{t('monitor:manual.sampleHint')}{template==='batchLocation'&&t('monitor:manual.onePoint')}</InlineAlert>}
    </Card.Content>
   </Card>
   <Card className="manual-send-card manual-draft-card" aria-label={t('monitor:manual.draft')}><Card.Header><div><Card.Title><FileCode2 size={15}/>{t('monitor:manual.draft')}</Card.Title><Card.Description>{t('monitor:manual.draftHint')}</Card.Description></div><Button variant="secondary" tone="accent" onPress={()=>setView('json')}><FileCode2 size={14}/>{isRaw?t('monitor:manual.editHex'):t('monitor:manual.editJson')}</Button></Card.Header>
    <Card.Content>{templateMismatch&&<InlineAlert status="warning" title={t('monitor:manual.mismatch')}>{t('monitor:manual.mismatchHint',{template:names[template],draft:names[draft.type]??draft.type})}</InlineAlert>}<div className="manual-draft-message"><span className="hint">{t('monitor:manual.current')}</span><Chip size="sm" variant="soft" color={isRaw||draft.error?'warning':'accent'}>{isRaw?t('monitor:manual.rawBytes'):names[draft.type]??(draft.type||t('monitor:manual.unknown'))}</Chip></div>
     {isRaw?<InlineAlert status="accent" title={t('monitor:manual.rawDraft')}>{t('monitor:manual.checkRaw')}</InlineAlert>:draft.error?<InlineAlert status="warning" title={t('monitor:manual.invalidDraft')}>{draft.error}</InlineAlert>:draft.type==='heartbeat'&&!Object.keys(draftFields).length?<p className="hint manual-draft-empty">{t('monitor:manual.emptyHeartbeat')}</p>:<ValueDetails value={draftFields}/>}
    </Card.Content>
   </Card>
  </div>{result}</div>
 </ToolDataView><footer className="manual-send-footer"><Button variant="primary" isDisabled={!terminalId||!canSend||interaction.state.pending} onPress={()=>void interaction.submit()}><Send size={14}/>{interaction.state.pending?t('monitor:manual.pending'):t('monitor:manual.send')}</Button><span className="hint">{!terminalId?t('monitor:manual.choose'):!canSend?t('monitor:manual.stopped'):t('monitor:manual.sendHint')}</span></footer></div>;
}

function useManualSend({adapter,runId,terminalId,send,isRaw}:{adapter:ProjectAdapter;runId:string;terminalId:string;send:string;isRaw:boolean}){
 const cache=useMemo(()=>manualInteractions(adapter),[adapter]);
 const key=cache.key(runId,terminalId);
 const read=useCallback(()=>cache.read(key),[cache,key]);
 const state=useSyncExternalStore(cache.subscribe,read,read);
 const [inputError,setInputError]=useState<SimulatorError|undefined>();
 const resultElement=useRef<HTMLDivElement>(null),revealResult=useRef(false);
 useEffect(()=>{if(!revealResult.current)return;const frame=requestAnimationFrame(()=>resultElement.current?.scrollIntoView({block:'nearest'}));if(!state.pending)revealResult.current=false;return()=>cancelAnimationFrame(frame);},[state,inputError]);
 const submit=async()=>{
  setInputError(undefined);revealResult.current=true;
  try{await cache.send({runId,terminalId,...(isRaw?{rawHex:send}:{body:JSON.parse(send)})});}
  catch(error){setInputError(hostError(error).detail);}
 };
 return {state,inputError,resultElement,submit};
}

function ManualInteractionResult({interaction}:{interaction:ReturnType<typeof useManualSend>}){
 useWorkbenchTranslation();
 const {state,inputError,resultElement}=interaction;
 const result=record(state.result),response=record(result.response),error=record(result.error);
 const outcomes:Record<string,[string,'success'|'danger'|'warning'|'default']>={success:[t('monitor:manual.success'),'success'],failed:[t('monitor:manual.failed'),'danger'],timeout:[t('monitor:manual.timeout'),'warning'],cancelled:[t('monitor:manual.cancelled'),'default'],sent:[t('monitor:traffic.sent'),'success']};
 const outcome=outcomes[word(result.state)]??[t('monitor:manual.notSent'),'default'];
 if(!state.pending&&!state.result&&!state.error&&!inputError)return null;
 return <Card ref={resultElement} className="manual-send-card manual-interaction-result" aria-label={t('monitor:manual.thisInteraction')}>
  <Card.Header><Card.Title>{t('monitor:manual.thisInteraction')}</Card.Title><Chip size="sm" variant="soft" color={inputError||state.error?'danger':state.pending?'accent':outcome[1]}>{inputError||state.error?t('monitor:manual.incomplete'):state.pending?t('monitor:manual.running'):outcome[0]}</Chip></Card.Header>
  <Card.Content>
   {state.pending?<InlineAlert status="accent" role="status" title={t('monitor:manual.waiting')} indicator={<Spinner size="sm"/>}>{t('monitor:manual.keepRunning')}</InlineAlert>:inputError||state.error?<InlineAlert status="danger" role="alert" title={t('monitor:manual.sendIncomplete')}>{inputError||state.diagnostic?<DiagnosticDetails error={(inputError??state.diagnostic)!} stateId="manual-input-diagnostic"/>:state.error}</InlineAlert>:<>
    <dl className="monitor-fact-grid"><MonitorFact title={t('monitor:manual.terminal')} tone="accent">{word(result.phoneNumber)}</MonitorFact><MonitorFact title={t('monitor:manual.sentAt')} tone="time">{formatDateTime(word(result.sentAt))}</MonitorFact>{result.serialNumber!==undefined&&<MonitorFact title={t('monitor:manual.serial')} tone="accent">{String(result.serialNumber)}</MonitorFact>}{response.elapsedMicros!==undefined&&<MonitorFact title={t('monitor:manual.elapsed')} tone="time">{formatNumber(Number(response.elapsedMicros)/1000,{minimumFractionDigits:3,maximumFractionDigits:3})} ms</MonitorFact>}</dl>
    {result.state==='sent'&&<InlineAlert status="success" title={t('monitor:manual.completed')}>{result.raw?t('monitor:manual.rawSent'):t('monitor:manual.noResponse')}</InlineAlert>}
    {result.state==='success'&&<InlineAlert status="success" title={t('monitor:manual.serverSuccess')}>{t('monitor:manual.serverSuccessHint')}</InlineAlert>}
    {error.message&&<InlineAlert status={error.category==='timeout'?'warning':'danger'} role="status" title={error.category==='timeout'?t('monitor:manual.timeout'):t('monitor:manual.unsuccessful')}>{error.category==='businessFailure'?t('monitor:manual.rejected',{result:String(record(record(response.body).data).result??t('monitor:manual.unknownResult'))}):error.category==='timeout'?t('monitor:manual.timeoutHint'):<DiagnosticDetails error={error as unknown as SimulatorError} stateId="manual-result-diagnostic"/>}</InlineAlert>}
    {response.body!=null&&<section><h4>{t('monitor:manual.response')}</h4><ValueDetails value={response.body}/></section>}
    {response.payloadOmitted===true&&<InlineAlert status="default" title={t('monitor:manual.omitted')}>{t('monitor:manual.omittedHint')}</InlineAlert>}
    <Details stateId="project-manual-tool:details:2" summary={t('monitor:manual.details')}><JsonView stateId="project-manual-tool:jsonview:3" label={t('monitor:manual.rawResult')} value={state.result!}/></Details>
   </>}
  </Card.Content>
 </Card>;
}

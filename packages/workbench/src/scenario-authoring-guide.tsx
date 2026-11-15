import {LocalizedCode,useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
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

const sections=[['document','documentTab',FileJson],['steps','stepsTab',Layers3],['messages','messagesTab',Send],['rules','rulesTab',ShieldCheck]] as const;
type GuideSection=(typeof sections)[number][0];
const minimalScene=JSON.stringify({formatVersion:1,name:'连接连通性检查',steps:[{id:'connect',type:'connect'},{id:'pause',type:'delay',duration:'100ms'},{id:'disconnect',type:'disconnect'}]},null,2);
const messageLabels:Record<string,string>={get registration(){return t('scenarios:guide.registration');},get authentication(){return t('scenarios:guide.authentication');},get heartbeat(){return t('scenarios:guide.heartbeat');},get position(){return t('scenarios:guide.position');},get batchLocation(){return t('scenarios:guide.batch');}};

function GuideField({name,optional=false,detail}:{name:string;optional?:boolean;detail?:string}){
 useWorkbenchTranslation();
 return <span className="scenario-guide-field"><code>{name}</code><span className="scenario-guide-field-meta"><Chip size="sm" variant="soft" color={optional?'success':'warning'}>{optional?t('scenarios:guide.optional'):t('scenarios:guide.required')}</Chip>{detail&&<small>{detail}</small>}</span></span>;
}

export function ScenarioAuthoringGuide({onCreate}:{onCreate:()=>void}){
 useWorkbenchTranslation();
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
 return <div className="scenario-authoring-guide" aria-label={t('scenarios:guide.title')}>
  <Card className="scenario-guide-start"><Card.Header className="scenario-guide-heading"><div><Card.Title><BookOpen size={17}/>{t('scenarios:guide.journey')}</Card.Title><Card.Description>{t('scenarios:guide.intro')}</Card.Description></div><Button variant="primary" onPress={onCreate}><FilePlus2 size={14}/>{t('scenarios:guide.createTemplate')}</Button></Card.Header><Card.Content>
   <ol className="scenario-authoring-flow">{[[t('scenarios:guide.create'),t('scenarios:guide.createHint')],[t('scenarios:guide.assign'),t('scenarios:guide.assignHint')],[t('scenarios:guide.saveRun'),t('scenarios:guide.saveRunHint')]].map(([title,description],index)=><li key={title}><Chip size="sm" variant="soft" color={index===2?'success':'accent'}>{index+1}</Chip><div><strong>{title}</strong><p>{description}</p></div></li>)}</ol>
  </Card.Content></Card>
  <Tabs variant="secondary" selectedKey={active} onSelectionChange={key=>setActive(String(key) as GuideSection)} className="scenario-guide-tabs">
   <Tabs.ListContainer><Tabs.List aria-label={t('scenarios:guide.sections')}>{sections.map(([id,title,Icon])=><Tabs.Tab key={id} id={id}><Tabs.Indicator/><Icon size={14}/>{t(`scenarios:guide.${title}`)}</Tabs.Tab>)}</Tabs.List></Tabs.ListContainer>
   <Tabs.Panel id="document">{active==='document'&&<Card className="scenario-guide-card"><Card.Header className="scenario-guide-heading"><div><Card.Title><FileJson size={16}/>{t('scenarios:guide.structure')}</Card.Title><Card.Description>{t('scenarios:guide.structureHint')}</Card.Description></div><Chip size="sm" variant="soft" color="accent">{t('scenarios:guide.format')}</Chip></Card.Header><Card.Content className="scenario-guide-columns">
    <div><dl className="scenario-guide-facts">
     <div><dt><GuideField name="formatVersion" detail={t('scenarios:guide.number')}/></dt><dd><LocalizedCode id="scenarios:guide.formatHint"/></dd></div>
     <div><dt><GuideField name="name" detail={t('scenarios:guide.text')}/></dt><dd>{t('scenarios:guide.nameHint')}</dd></div>
     <div><dt><GuideField name="variables" optional detail={t('scenarios:guide.object')}/></dt><dd><LocalizedCode id="scenarios:guide.variablesHint"/></dd></div>
     <div><dt><GuideField name="steps" detail={t('scenarios:guide.array')}/></dt><dd><LocalizedCode id="scenarios:guide.stepsHint"/></dd></div>
    </dl><InlineAlert status="accent" className="scenario-guide-tip" title={t('scenarios:guide.connectionTitle')}>{t('scenarios:guide.connectionHint')}</InlineAlert></div>
    <CodeEditor stateId="scenario-authoring-guide:codeeditor:1" label={t('scenarios:guide.minimal')} readOnly rows={14} value={minimalScene}/>
   </Card.Content></Card>}</Tabs.Panel>
   <Tabs.Panel id="steps">{active==='steps'&&<Card className="scenario-guide-card"><Card.Header className="scenario-guide-lookup"><Label className="scenario-guide-selector">{t('scenarios:guide.stepType')}<Select variant="secondary" aria-label={t('scenarios:guide.stepLookup')} value={type} onValueChange={setType}>{stepDefinitions.map(item=><SelectOption key={item.type} value={item.type}><span className="scenario-guide-step-option"><ScenarioStepIcon type={item.type}/><span>{item.type} · {item.title}</span></span></SelectOption>)}</Select></Label><Card.Description>{definition.description}</Card.Description></Card.Header><Card.Content>
    <div className="scenario-guide-columns"><div><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label={t('scenarios:guide.fieldTable')}><Table.Header><Table.Column isRowHeader>{t('scenarios:guide.field')}</Table.Column><Table.Column>{t('scenarios:guide.fieldHint')}</Table.Column></Table.Header><Table.Body>
     <Table.Row key="id"><Table.Cell><GuideField name="id" detail={t('scenarios:guide.common')}/></Table.Cell><Table.Cell>{t('scenarios:guide.idHint')}</Table.Cell></Table.Row>
     <Table.Row key="type"><Table.Cell><GuideField name="type" detail={t('scenarios:guide.common')}/></Table.Cell><Table.Cell><LocalizedCode id="scenarios:guide.typeHint" values={{type:definition.type}}/></Table.Cell></Table.Row>
     <Table.Row key="alias"><Table.Cell><GuideField name="alias" optional detail={t('scenarios:guide.common')}/></Table.Cell><Table.Cell>{t('scenarios:guide.aliasHint')}</Table.Cell></Table.Row>
     {definition.fields.map(field=><Table.Row key={field.key}><Table.Cell><GuideField name={field.key} optional={field.optional}/></Table.Cell><Table.Cell>{field.description}</Table.Cell></Table.Row>)}
    </Table.Body></Table.Content></Table.ScrollContainer></Table>{definition.fields.length===0&&<p className="hint scenario-guide-footnote">{t('scenarios:guide.noParameters')}</p>}</div><figure className="scenario-guide-example"><CodeEditor stateId="scenario-authoring-guide:codeeditor:2" label={t('scenarios:guide.stepExample')} value={JSON.stringify(definition.example,null,2)} readOnly rows={14}/><figcaption className="scenario-guide-example-caption"><Info size={13} aria-hidden="true"/><span><LocalizedCode id="scenarios:guide.stepExampleHint"/></span></figcaption></figure></div>
   </Card.Content></Card>}</Tabs.Panel>
   <Tabs.Panel id="messages">{active==='messages'&&<Card className="scenario-guide-card"><Card.Header className="scenario-guide-heading"><div><Card.Title><Send size={16}/>{t('scenarios:guide.messageBindings')}</Card.Title><Card.Description><LocalizedCode id="scenarios:guide.messageBindingsHint"/></Card.Description></div><Label className="scenario-guide-selector">{t('scenarios:guide.messageType')}<Select variant="secondary" aria-label={t('scenarios:guide.messageLookup')} value={messageType} onValueChange={setMessageType}>{messageExamples.map(step=>{const type=(step.message as {type:string}).type;return <SelectOption key={type} value={type}>{messageLabels[type]}</SelectOption>;})}</Select></Label></Card.Header><Card.Content>
    <p className="scenario-guide-description"><LocalizedCode id="scenarios:guide.sendHint"/></p>
    <div className="scenario-guide-columns"><dl className="scenario-guide-facts">
     <div><dt><Chip size="sm" variant="soft" color="accent"><Settings2 size={13} aria-hidden="true"/><Chip.Label>{t('scenarios:guide.readTerminal')}</Chip.Label></Chip></dt><dd><LocalizedCode id="scenarios:guide.builtinVariables"/></dd></div>
     <div><dt><Chip size="sm" variant="soft" color="success"><KeyRound size={13} aria-hidden="true"/><Chip.Label>{t('scenarios:guide.extractAuth')}</Chip.Label></Chip></dt><dd><LocalizedCode id="scenarios:guide.extractAuthHint"/></dd></div>
     <div><dt><Chip size="sm" variant="soft" color="accent"><Link2 size={13} aria-hidden="true"/><Chip.Label>{t('scenarios:guide.bindFields')}</Chip.Label></Chip></dt><dd><LocalizedCode id="scenarios:guide.bindHint"/></dd></div>
     <div><dt><Chip size="sm" variant="soft" color="warning"><Layers3 size={13} aria-hidden="true"/><Chip.Label>{t('scenarios:guide.scope')}</Chip.Label></Chip></dt><dd><LocalizedCode id="scenarios:guide.scopeHint"/></dd></div>
     <div><dt><Chip size="sm" variant="soft" color="default"><Ruler size={13} aria-hidden="true"/><Chip.Label>{t('scenarios:guide.units')}</Chip.Label></Chip></dt><dd><LocalizedCode id="scenarios:guide.unitsHint"/></dd></div>
    </dl><div><CodeEditor stateId="scenario-authoring-guide:codeeditor:3" label={t('scenarios:guide.sendExample')} value={JSON.stringify(messageExample,null,2)} readOnly rows={18}/>{messageType==='batchLocation'&&<InlineAlert status="warning" className="scenario-guide-tip" title={t('scenarios:guide.batchTitle')}>{t('scenarios:guide.batchHint')}</InlineAlert>}</div></div>
   </Card.Content></Card>}</Tabs.Panel>
   <Tabs.Panel id="rules">{active==='rules'&&<div className="scenario-guide-rules">
    <Card className="scenario-guide-card"><Card.Header><Card.Title><Repeat2 size={16}/>{t('scenarios:guide.sequence')}</Card.Title></Card.Header><Card.Content><ul className="scenario-guide-notes"><li><LocalizedCode id="scenarios:guide.rootOnce"/></li><li><LocalizedCode id="scenarios:guide.duration"/></li></ul></Card.Content></Card>
    <Card className="scenario-guide-card"><Card.Header><Card.Title><CheckCircle2 size={16}/>{t('scenarios:guide.sendResults')}</Card.Title></Card.Header><Card.Content><ul className="scenario-guide-notes"><li><LocalizedCode id="scenarios:guide.sendSuccess"/></li><li><LocalizedCode id="scenarios:guide.continueFailure"/></li><li>{t('scenarios:guide.validation')}</li></ul></Card.Content></Card>
    <Card className="scenario-guide-card"><Card.Header><Card.Title><RefreshCw size={16}/>{t('scenarios:guide.reconnect')}</Card.Title></Card.Header><Card.Content><ul className="scenario-guide-notes"><li>{t('scenarios:guide.noReplay')}</li><li>{t('scenarios:guide.recoveryHint')}</li></ul></Card.Content></Card>
    <Card className="scenario-guide-card"><Card.Header><Card.Title><RadioTower size={16}/>{t('scenarios:guide.versionGeneration')}</Card.Title></Card.Header><Card.Content><ul className="scenario-guide-notes"><li><LocalizedCode id="scenarios:guide.versionsHint"/></li><li>{t('scenarios:guide.generatorHint')}</li></ul></Card.Content></Card>
   </div>}</Tabs.Panel>
  </Tabs>
 </div>;
}

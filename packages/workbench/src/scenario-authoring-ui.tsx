import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {InlineAlert} from './inline-alert';
import {useDeferredValue,useMemo,useState} from 'react';
import {Popover} from '@heroui/react/popover';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {TextField} from '@heroui/react/textfield';
import {InputGroup} from '@heroui/react/input-group';
import {BookOpen,CheckCircle2,Clock3,FileJson,FilePlus2,MapPin,TriangleAlert} from 'lucide-react';
import type {Edition} from './contracts';
import {Button,Checkbox,Input,Label,Select,SelectOption} from './ui';
import {CodeEditor} from './code-editor';
import {FieldHelpLabel} from './field-help';
import {createScenarioTemplate,inspectScenarioText,newScenarioTemplate,scenarioTemplates,templateCommonIssue,templateErrors,type ScenarioTemplateDraft,type ScenarioTemplateId} from './scenario-authoring';
import './scenario-authoring.css';

export function ScenarioTemplateForm({value,onChange,resources,versions,onCreate,onCancel,onGuide,destination='project'}:{destination?:'project'|'library';value:ScenarioTemplateDraft;onChange:(value:ScenarioTemplateDraft)=>void;resources:Record<string,string>;versions:readonly Edition[];onCreate:()=>void;onCancel:()=>void;onGuide:()=>void}){
 useWorkbenchTranslation();
 const [preview,setPreview]=useState(false);
 const errors=templateErrors(value,resources,versions);
 const template=scenarioTemplates.find(item=>item.id===value.template)!;
 const compatibility=templateCommonIssue(value,versions);
 const content=useMemo(()=>errors.length?'':createScenarioTemplate(value),[value,errors]);
 const change=(patch:Partial<ScenarioTemplateDraft>)=>onChange({...value,...patch});
 const field=(key:'name'|'path'|'heartbeatInterval'|'locationInterval'|'count'|'latitude'|'longitude',label:string,hint?:string)=>{
  const coordinate=key==='latitude'||key==='longitude';
  return <TextField fullWidth variant="secondary" className="scenario-template-field" value={value[key]} onChange={text=>change({[key]:text})}>
   {hint?<FieldHelpLabel label={label}><p>{hint}</p></FieldHelpLabel>:<Label>{label}</Label>}
   {coordinate?<InputGroup fullWidth><InputGroup.Input aria-label={label} inputMode="decimal"/><InputGroup.Suffix>°</InputGroup.Suffix></InputGroup>:<Input aria-label={label} inputMode={key==='count'?'numeric':undefined}/>}
  </TextField>;
 };
 return <form className="scenario-template-form" aria-label={t('scenarios:authoring.fromTemplate')} onSubmit={event=>{event.preventDefault();if(!errors.length)onCreate();}}>
  <header className="scenario-template-heading"><div><h3><FilePlus2 size={16}/>{t('scenarios:authoring.fromTemplate')}</h3><p>{t('scenarios:authoring.intro')}</p></div><div className="scenario-template-actions"><Button variant="ghost" onPress={onGuide}><BookOpen size={14}/>{t('scenarios:authoring.guide')}</Button><Button variant="secondary" onPress={onCancel}>{t('scenarios:authoring.backVisual')}</Button></div></header>
  <Card className="scenario-template-card"><Card.Header><Card.Title><FileJson size={16}/>{t('scenarios:authoring.basics')}</Card.Title><div className="scenario-template-versions"><span>{t('scenarios:authoring.versions')}</span>{template.versions.map(version=><Chip key={version} size="sm" variant="soft" color="accent">{version}</Chip>)}</div></Card.Header><Card.Content>
   <div className="scenario-template-fields"><Label className="scenario-template-selector">{t('scenarios:authoring.template')}<Select variant="secondary" aria-label={t('scenarios:authoring.template')} value={value.template} onValueChange={template=>{const next=newScenarioTemplate(resources,template as ScenarioTemplateId);change({template:next.template,name:next.name,path:next.path,useCommon:false});}}>{scenarioTemplates.map(item=><SelectOption key={item.id} value={item.id}>{item.title}</SelectOption>)}</Select></Label>{field('name',t('scenarios:authoring.name'))}{destination==='project'&&field('path',t('scenarios:authoring.path'),t('scenarios:authoring.pathHint'))}</div>
   <p className="scenario-template-summary">{template.description}</p>
  </Card.Content></Card>
  {value.template!=='connection-smoke'&&<div className="scenario-template-parameters">
   <Card className="scenario-template-card" data-tone="warning"><Card.Header><Card.Title><Clock3 size={16}/>{t('scenarios:authoring.frequency')}</Card.Title><Chip size="sm" variant="soft" color="warning">{t('scenarios:authoring.periods')}</Chip></Card.Header><Card.Content className="scenario-template-inputs">{field('heartbeatInterval',t('scenarios:authoring.heartbeat'),t('scenarios:authoring.heartbeatHint'))}{field('locationInterval',t('scenarios:authoring.location'),t('scenarios:authoring.locationHint'))}{value.template.startsWith('batch-')&&field('count',t('scenarios:authoring.points'),t('scenarios:authoring.pointsHint'))}</Card.Content></Card>
   <Card className="scenario-template-card" data-tone="success"><Card.Header><Card.Title><MapPin size={16}/>{t('scenarios:authoring.origin')}</Card.Title><Chip size="sm" variant="soft" color="success">{t('scenarios:authoring.stationary')}</Chip></Card.Header><Card.Content className="scenario-template-inputs">{field('latitude',t('scenarios:authoring.latitude'),t('scenarios:authoring.latitudeHint'))}{field('longitude',t('scenarios:authoring.longitude'),t('scenarios:authoring.longitudeHint'))}</Card.Content></Card>
  </div>}
  <InlineAlert status="accent" title={value.template==='connection-smoke'?t('scenarios:authoring.oneShot'):t('scenarios:authoring.handshake')}>{value.template==='connection-smoke'?t('scenarios:authoring.oneShotNote'):t('scenarios:authoring.handshakeNote')}</InlineAlert>
  {compatibility&&<InlineAlert status="warning" className="scenario-template-notice" title={t('scenarios:authoring.incompatible')}>{t('scenarios:authoring.assignSeparately',{issue:compatibility})}</InlineAlert>}
  {value.useCommon&&<InlineAlert status="accent" className="scenario-template-notice" title={t('scenarios:authoring.afterSave')}>{t('scenarios:authoring.recoveryNote')}</InlineAlert>}
  {errors.length>0&&<InlineAlert status="warning" className="scenario-template-notice" title={t('scenarios:authoring.fixParameters')}><ul className="scenario-authoring-issues" aria-label={t('scenarios:authoring.parameterIssues')}>{errors.map(error=><li key={error}>{error}</li>)}</ul></InlineAlert>}
  <footer className="scenario-template-footer"><div className="scenario-template-save">{destination==='project'&&<Checkbox label={t('scenarios:authoring.setCommon')} checked={value.useCommon} disabled={Boolean(compatibility)} onChange={useCommon=>change({useCommon})}>{t('scenarios:authoring.setCommon')}</Checkbox>}<p>{destination==='project'?t('scenarios:authoring.commonNote'):t('scenarios:authoring.libraryNote')}</p></div><div className="scenario-template-actions"><Button variant="secondary" onPress={()=>setPreview(open=>!open)} aria-expanded={preview}><FileJson size={14}/>{preview?t('scenarios:authoring.hidePreview'):t('scenarios:authoring.preview')}</Button><Button type="submit" variant="primary" isDisabled={errors.length>0}><FilePlus2 size={14}/>{destination==='project'?t('scenarios:authoring.create'):t('scenarios:authoring.generate')}</Button></div></footer>
  {preview&&(content?<CodeEditor stateId="scenario-authoring-ui:codeeditor:1" label={t('scenarios:authoring.previewLabel')} filename={value.path} value={content} readOnly rows={14}/>:<p className="hint">{t('scenarios:authoring.previewHint')}</p>)}
 </form>;
}

export function ScenarioTextDiagnostics({content,onGuide,compact=false}:{content:string;onGuide:()=>void;compact?:boolean}){
 useWorkbenchTranslation();
 const deferred=useDeferredValue(content);
 const diagnostics=inspectScenarioText(deferred);
 const pending=deferred!==content,hasErrors=diagnostics.some(item=>item.tone==='error');
 if(compact)return <section className="scenario-diagnostics-compact" aria-label={t('scenarios:check.format')} aria-busy={pending}><Popover><Button variant="ghost" tone={hasErrors?'danger':diagnostics.length?'warning':undefined} aria-label={t('scenarios:check.details')}>{diagnostics.length?<TriangleAlert size={14}/>:<CheckCircle2 size={14}/>}<span>{pending?t('scenarios:check.pending'):hasErrors?t('scenarios:check.issueCount',{count:diagnostics.length}):diagnostics.length?t('scenarios:check.notes'):t('scenarios:check.passed')}</span></Button><Popover.Content placement="top start" className="scenario-diagnostics-popover"><Popover.Dialog><Popover.Heading>{t('scenarios:check.title')}</Popover.Heading>{pending?<p>{t('scenarios:check.checking')}</p>:diagnostics.length>0?<ul>{diagnostics.map((item,index)=><li key={index} className={item.tone==='error'?'failure':'warning'}><code>{item.path}</code><p>{t('scenarios:check.location',{line:item.line,column:item.column,message:item.message})}</p></li>)}</ul>:<p>{t('scenarios:check.success')}</p>}<p className="hint">{t('scenarios:check.scope')}</p><Button variant="ghost" onPress={onGuide}>{t('scenarios:check.guide')}</Button></Popover.Dialog></Popover.Content></Popover><span className="scenario-preflight-note">{t('scenarios:check.notPreflighted')}</span></section>;
 return <InlineAlert status={pending?'accent':hasErrors?'danger':diagnostics.length?'warning':'success'} className="scenario-text-diagnostics" aria-label={t('scenarios:check.format')} aria-busy={pending} title={pending?t('scenarios:check.checking'):hasErrors?t('scenarios:check.fix'):diagnostics.length?t('scenarios:check.notes'):t('scenarios:check.formatPassed')} actions={<Button variant="ghost" onPress={onGuide}>{t('scenarios:check.guide')}</Button>}>
  {!pending&&diagnostics.length>0&&<ul>{diagnostics.map((item,index)=><li key={index}><code>{item.path}</code><span>{t('scenarios:check.location',{line:item.line,column:item.column,message:item.message})}</span></li>)}</ul>}
  {t('scenarios:check.scopeNote')}</InlineAlert>;
}

export {ScenarioAuthoringGuide} from './scenario-authoring-guide';

import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {useId} from 'react';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {TextField} from '@heroui/react/textfield';
import {NumberField} from '@heroui/react/number-field';
import {RadioGroup} from '@heroui/react/radio-group';
import {Radio} from '@heroui/react/radio';
import {FieldError} from '@heroui/react/field-error';
import {ArrowRight,Calculator,Hash,Users} from 'lucide-react';
import {Button,Input,Label} from './ui';
import {FieldHelpLabel} from './field-help';
import {inspectGroupRange} from './project-terminal-range';
import type {GroupConfig} from './contracts';
import './project-group-basics.css';

export function ProjectGroupBasics({group,label,onChange}:{group:GroupConfig;label:string;onChange:(patch:Partial<GroupConfig>)=>void}){
 useWorkbenchTranslation();
 const id=useId();
 const range=inspectGroupRange(group),invalid=Object.keys(range.errors).length>0;
 const phoneWidth=group.version==='2019'?20:12;
 return <Card className="project-group-basics" role="region" aria-label={t('terminals:groupBasicsLabel',{label:label})}>
  <Card.Header className="group-basics-heading"><div><Card.Title><Users size={16}/>{t('terminals:groupBasics')}</Card.Title><Card.Description>{t('terminals:rangeHelp')}</Card.Description></div><Chip size="sm" variant="soft" color={invalid?'warning':'accent'}>{invalid?t('terminals:checkRange'):`JT/T 808 · ${group.version}`}</Chip></Card.Header>
  <Card.Content className="group-basics-content">
   <div className="group-basics-identity">
    <TextField fullWidth variant="secondary" className="group-basics-field" id={`${id}-name`} aria-label={t('terminals:nameLabel',{label:label})} value={group.name??''} onChange={name=>onChange({name})}><FieldHelpLabel label={t('terminals:groupName')} standalone htmlFor={`${id}-name`}><p>{t('terminals:groupNameHelp')}</p></FieldHelpLabel><Input placeholder={t('terminals:exampleGroup')}/></TextField>
    <RadioGroup variant="secondary" className="group-basics-field" orientation="horizontal" aria-label={t('terminals:editionLabel',{label:label})} value={group.version} onChange={version=>onChange({version:version as GroupConfig['version']})}><FieldHelpLabel label={t('dashboard:edition')} standalone><p>{t('terminals:phoneWidthHelp')}</p><p>{t('terminals:editionHelp')}</p></FieldHelpLabel><div className="group-basics-options">{['2011','2013','2019'].map(version=><Radio key={version} value={version}><Radio.Content><Radio.Control><Radio.Indicator/></Radio.Control><Label>{version}</Label></Radio.Content></Radio>)}</div></RadioGroup>
    <NumberField fullWidth variant="secondary" className="group-basics-field" id={`${id}-count`} aria-label={t('terminals:countLabel',{label:label})} value={group.count||NaN} minValue={1} maxValue={4294967295} step={1} formatOptions={{useGrouping:false,maximumFractionDigits:0}} isInvalid={Boolean(range.errors.count)} onChange={count=>onChange({count:Number.isNaN(count)?0:count})}><FieldHelpLabel label={t('terminals:count')} standalone htmlFor={`${id}-count`}><p>{t('terminals:countHelp')}</p><p>{t('terminals:partialRangeHelp')}</p></FieldHelpLabel><NumberField.Group><NumberField.DecrementButton aria-label={t('terminals:decreaseCount',{label:label})}/><NumberField.Input/><NumberField.IncrementButton aria-label={t('terminals:increaseCount',{label:label})}/></NumberField.Group>{range.errors.count&&<FieldError>{range.errors.count}</FieldError>}</NumberField>
   </div>
   <div className="group-basics-range">{(['start','end'] as const).map(key=><TextField key={key} id={`${id}-${key}`} aria-label={`${label} ${key==='start'?t('terminals:startNumber'):t('terminals:endNumber')}`} fullWidth variant="secondary" className="group-basics-field" value={group.range[key]} onChange={value=>onChange({range:{...group.range,[key]:value}})} isInvalid={Boolean(range.errors[key])}><FieldHelpLabel label={key==='start'?t('terminals:startNumber'):t('terminals:endNumber')} standalone htmlFor={`${id}-${key}`}><p>{key==='start'?t('terminals:startHelp'):t('terminals:endHelp')}</p><p>{t('terminals:digitHelp',{width:phoneWidth})}</p></FieldHelpLabel><Input className="mono" inputMode="numeric" autoComplete="off" spellCheck={false}/>{range.errors[key]&&<FieldError>{range.errors[key]}</FieldError>}</TextField>)}</div>
  </Card.Content>
  <Card.Footer className="group-basics-summary"><div className="group-basics-range-state"><Hash size={14} aria-hidden="true"/><span>{t('terminals:capacity')}</span><Chip size="sm" variant="soft" color={range.errors.count?'warning':range.capacity!==undefined?'success':'default'}>{range.capacity===undefined?t('terminals:rangePending'):t('terminals:capacityCount',{count:range.capacity})}</Chip><span>{t('terminals:inclusive')}</span></div>{range.suggestedEnd&&range.suggestedEnd!==group.range.end&&<Button variant="secondary" tone="accent" onPress={()=>onChange({range:{...group.range,end:range.suggestedEnd!}})}><Calculator size={14}/>{t('terminals:calculateEnd')}</Button>}{!invalid&&range.allocatedEnd&&<div className="group-basics-allocation"><span>{t('terminals:allocated')}</span><code>{group.range.start}</code><ArrowRight size={12} aria-hidden="true"/><code>{range.allocatedEnd}</code><span>{t('terminals:totalCount',{count:group.count})}</span></div>}</Card.Footer>
 </Card>;
}

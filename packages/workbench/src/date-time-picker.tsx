import {useContext,useMemo} from 'react';
import type {ComponentProps,ReactNode} from 'react';
import {DateFieldStateContext} from 'react-aria-components';
import {getLocalTimeZone,now} from '@internationalized/date';
import {DatePicker} from '@heroui/react/date-picker';
import {DateInputGroup} from '@heroui/react/date-input-group';
import {Calendar} from '@heroui/react/calendar';
import {X} from 'lucide-react';
import {Button,Label} from './ui';
import {FieldHelpLabel} from './field-help';
import {filterInstant,fixedPickerSegments,pickerDateTime,pickerSegmentText} from './date-time';
import {useWorkbenchTranslation} from './localization-react';

function FixedDateSegment({original}:{original:ComponentProps<typeof DateInputGroup.Segment>['segment']}){
 const state=useContext(DateFieldStateContext);
 const ordered=useMemo(()=>fixedPickerSegments(state?.segments??[]),[state?.segments]);
 const index=state?.segments.indexOf(original)??-1,segment=ordered[index];
 return segment?<DateInputGroup.Segment segment={segment}>{pickerSegmentText(segment)}</DateInputGroup.Segment>:null;
}

export function DateTimePicker({label,accessibleLabel,value,onChange,help,isDisabled,variant}:{label:string;accessibleLabel:string;value:string;onChange:(value:string)=>void;help?:ReactNode;isDisabled?:boolean;variant?:ComponentProps<typeof DateInputGroup>['variant']}){
 const {t}=useWorkbenchTranslation();
 const timeZone=getLocalTimeZone();
 const date=useMemo(()=>pickerDateTime(value,timeZone),[value,timeZone]);
 const placeholder=useMemo(()=>now(timeZone).set({millisecond:0}),[timeZone]);
 return <DatePicker className="monitor-date-picker" aria-label={accessibleLabel} value={date} onChange={next=>onChange(filterInstant(next))} granularity="second" hourCycle={24} hideTimeZone placeholderValue={placeholder} shouldCloseOnSelect={false} isDisabled={isDisabled}>
  {help?<FieldHelpLabel label={label}>{help}</FieldHelpLabel>:<Label>{label}</Label>}
  <DateInputGroup fullWidth variant={variant}><DateInputGroup.InputContainer>
   <DateInputGroup.Input>{segment=><FixedDateSegment original={segment}/>}</DateInputGroup.Input>
   <span className="date-time-fraction" title={t('common:date.precision')} aria-label={date?t('common:date.milliseconds',{value:date.millisecond}):t('common:date.fraction')}>.{date?String(date.millisecond).padStart(3,'0'):'SSS'}</span>
  </DateInputGroup.InputContainer><DateInputGroup.Suffix>
   {value&&<Button slot={null} variant="ghost" size="sm" isIconOnly aria-label={t('common:date.clear',{label:accessibleLabel})} isDisabled={isDisabled} onPress={()=>onChange('')}><X size={13}/></Button>}
   <DatePicker.Trigger aria-label={t('common:date.choose',{label:accessibleLabel})} aria-labelledby=""><DatePicker.TriggerIndicator/></DatePicker.Trigger>
  </DateInputGroup.Suffix></DateInputGroup>
  <DatePicker.Popover className="monitor-date-popover" aria-label={t('common:date.calendar',{label})}><Calendar aria-label={t('common:date.day',{label})}>
   <Calendar.Header><Calendar.NavButton slot="previous"/><Calendar.Heading/><Calendar.NavButton slot="next"/></Calendar.Header>
   <Calendar.Grid><Calendar.GridHeader>{day=><Calendar.HeaderCell>{day}</Calendar.HeaderCell>}</Calendar.GridHeader><Calendar.GridBody>{day=><Calendar.Cell date={day}/>}</Calendar.GridBody></Calendar.Grid>
  </Calendar><p className="hint">{t('common:date.help')}</p></DatePicker.Popover>
 </DatePicker>;
}

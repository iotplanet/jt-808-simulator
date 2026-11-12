import {useMemo} from 'react';
import type {ComponentProps,ReactNode} from 'react';
import {I18nProvider} from 'react-aria-components';
import {getLocalTimeZone,now} from '@internationalized/date';
import {DatePicker} from '@heroui/react/date-picker';
import {DateInputGroup} from '@heroui/react/date-input-group';
import {Calendar} from '@heroui/react/calendar';
import {X} from 'lucide-react';
import {Button,Label} from './ui';
import {FieldHelpLabel} from './field-help';
import {filterInstant,pickerDateTime,pickerSegmentText} from './date-time';

export function DateTimePicker({label,accessibleLabel,value,onChange,help,isDisabled,variant}:{label:string;accessibleLabel:string;value:string;onChange:(value:string)=>void;help?:ReactNode;isDisabled?:boolean;variant?:ComponentProps<typeof DateInputGroup>['variant']}){
 const timeZone=getLocalTimeZone();
 const date=useMemo(()=>pickerDateTime(value,timeZone),[value,timeZone]);
 const placeholder=useMemo(()=>now(timeZone).set({millisecond:0}),[timeZone]);
 return <I18nProvider locale="zh-CN"><DatePicker className="monitor-date-picker" aria-label={accessibleLabel} value={date} onChange={next=>onChange(filterInstant(next))} granularity="second" hourCycle={24} hideTimeZone placeholderValue={placeholder} shouldCloseOnSelect={false} isDisabled={isDisabled}>
  {help?<FieldHelpLabel label={label}>{help}</FieldHelpLabel>:<Label>{label}</Label>}
  <DateInputGroup fullWidth variant={variant}><DateInputGroup.InputContainer>
   <DateInputGroup.Input>{segment=><DateInputGroup.Segment segment={segment}>{pickerSegmentText(segment)}</DateInputGroup.Segment>}</DateInputGroup.Input>
   <span className="date-time-fraction" title="保留原始时间的毫秒精度" aria-label={date?`毫秒 ${date.millisecond}`:'毫秒'}>.{date?String(date.millisecond).padStart(3,'0'):'SSS'}</span>
  </DateInputGroup.InputContainer><DateInputGroup.Suffix>
   {value&&<Button slot={null} variant="ghost" size="sm" isIconOnly aria-label={`清除${accessibleLabel}`} isDisabled={isDisabled} onPress={()=>onChange('')}><X size={13}/></Button>}
   <DatePicker.Trigger aria-label={`选择${accessibleLabel}`} aria-labelledby=""><DatePicker.TriggerIndicator/></DatePicker.Trigger>
  </DateInputGroup.Suffix></DateInputGroup>
  <DatePicker.Popover className="monitor-date-popover" aria-label={`${label}日历`}><Calendar aria-label={`${label}日期`}>
   <Calendar.Header><Calendar.NavButton slot="previous"/><Calendar.Heading/><Calendar.NavButton slot="next"/></Calendar.Header>
   <Calendar.Grid><Calendar.GridHeader>{day=><Calendar.HeaderCell>{day}</Calendar.HeaderCell>}</Calendar.GridHeader><Calendar.GridBody>{day=><Calendar.Cell date={day}/>}</Calendar.GridBody></Calendar.Grid>
  </Calendar><p className="hint">时间可在输入框中分段编辑，按本机时区显示。</p></DatePicker.Popover>
 </DatePicker></I18nProvider>;
}

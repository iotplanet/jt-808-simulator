import {useMemo} from 'react';
import {I18nProvider} from 'react-aria-components';
import {getLocalTimeZone,now} from '@internationalized/date';
import {DatePicker} from '@heroui/react/date-picker';
import {DateInputGroup} from '@heroui/react/date-input-group';
import {Calendar} from '@heroui/react/calendar';
import {X} from 'lucide-react';
import {Button,Label} from './ui';
import {filterInstant,pickerDateTime} from './date-time';

export function DateTimePicker({label,accessibleLabel,value,onChange}:{label:string;accessibleLabel:string;value:string;onChange:(value:string)=>void}){
 const timeZone=getLocalTimeZone();
 const date=useMemo(()=>pickerDateTime(value,timeZone),[value,timeZone]);
 const placeholder=useMemo(()=>now(timeZone).set({millisecond:0}),[timeZone]);
 return <I18nProvider locale="zh-CN"><DatePicker className="monitor-date-picker" aria-label={accessibleLabel} value={date} onChange={next=>onChange(filterInstant(next))} granularity="second" hourCycle={24} hideTimeZone placeholderValue={placeholder} shouldCloseOnSelect={false}>
  <Label>{label}</Label>
  <DateInputGroup fullWidth><DateInputGroup.InputContainer>
   <DateInputGroup.Input>{segment=><DateInputGroup.Segment segment={segment}/>}</DateInputGroup.Input>
   {date&&date.millisecond!==0&&<span className="date-time-fraction" title="保留原始时间的毫秒精度" aria-label={`毫秒 ${date.millisecond}`}>.{String(date.millisecond).padStart(3,'0')}</span>}
  </DateInputGroup.InputContainer><DateInputGroup.Suffix>
   {value&&<Button variant="ghost" size="sm" isIconOnly aria-label={`清除${accessibleLabel}`} onPress={()=>onChange('')}><X size={13}/></Button>}
   <DatePicker.Trigger aria-label={`选择${accessibleLabel}`}><DatePicker.TriggerIndicator/></DatePicker.Trigger>
  </DateInputGroup.Suffix></DateInputGroup>
  <DatePicker.Popover className="monitor-date-popover" aria-label={`${label}日历`}><Calendar aria-label={`${label}日期`}>
   <Calendar.Header><Calendar.NavButton slot="previous"/><Calendar.Heading/><Calendar.NavButton slot="next"/></Calendar.Header>
   <Calendar.Grid><Calendar.GridHeader>{day=><Calendar.HeaderCell>{day}</Calendar.HeaderCell>}</Calendar.GridHeader><Calendar.GridBody>{day=><Calendar.Cell date={day}/>}</Calendar.GridBody></Calendar.Grid>
  </Calendar><p className="hint">时间可在输入框中分段编辑，按本机时区显示。</p></DatePicker.Popover>
 </DatePicker></I18nProvider>;
}

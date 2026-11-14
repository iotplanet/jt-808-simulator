import type {CSSProperties} from 'react';
import {Popover} from '@heroui/react/popover';
import {RadioGroup} from '@heroui/react/radio-group';
import {Radio} from '@heroui/react/radio';
import {Check,Palette} from 'lucide-react';
import {Button,Label} from './ui';
import {themeAccents,type ThemeAccent} from './theme-palette';
import './theme-accent-picker.css';

export function ThemeAccentPicker({value,onChange}:{value:ThemeAccent;onChange:(value:ThemeAccent)=>void}){
 const selected=themeAccents.find(accent=>accent.id===value)!;
 return <Popover><Button variant="ghost" isIconOnly aria-label="主题色" title={`主题色：${selected.name}`}><Palette size={16} className="theme-accent-icon"/></Button>
  <Popover.Content placement="bottom end" className="theme-accent-popover"><Popover.Dialog className="theme-accent-dialog" aria-label="主题色配置">
   <div className="theme-accent-heading"><Popover.Heading className="theme-accent-title">主题色</Popover.Heading><span>{selected.name}</span></div>
   <RadioGroup aria-label="主题色" orientation="horizontal" value={value} onChange={value=>onChange(value as ThemeAccent)} className="theme-accent-grid">
    {themeAccents.map(accent=><Radio key={accent.id} value={accent.id} className="theme-accent-option"><Radio.Content className="theme-accent-choice">
     <span aria-hidden="true" className="theme-accent-swatch" style={{'--swatch':accent.swatch} as CSSProperties}>{value===accent.id&&<Check size={19} strokeWidth={2.5}/>}</span>
     <Label>{accent.name}</Label>
    </Radio.Content></Radio>)}
   </RadioGroup>
   <p className="theme-accent-note">即时生效 · 自动记住选择</p>
  </Popover.Dialog></Popover.Content>
 </Popover>;
}

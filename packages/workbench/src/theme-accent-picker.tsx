import type {CSSProperties} from 'react';
import {Popover} from '@heroui/react/popover';
import {RadioGroup} from '@heroui/react/radio-group';
import {Radio} from '@heroui/react/radio';
import {Check,Palette} from 'lucide-react';
import {Button,Label} from './ui';
import {themeAccents,type ThemeAccent} from './theme-palette';
import './theme-accent-picker.css';
import {useWorkbenchTranslation} from './localization-react';

export function ThemeAccentPicker({value,onChange}:{value:ThemeAccent;onChange:(value:ThemeAccent)=>void}){
 const {t}=useWorkbenchTranslation();
 const selected=themeAccents.find(accent=>accent.id===value)!;
 return <Popover><Button variant="ghost" isIconOnly aria-label={t('shell:accent')} title={t('shell:accentDescription',{name:t(`shell:${selected.id}`)})}><Palette size={16} className="theme-accent-icon"/></Button>
  <Popover.Content placement="bottom end" className="theme-accent-popover"><Popover.Dialog className="theme-accent-dialog" aria-label={t('shell:accentSettings')}>
   <div className="theme-accent-heading"><Popover.Heading className="theme-accent-title">{t('shell:accent')}</Popover.Heading><span>{t(`shell:${selected.id}`)}</span></div>
   <RadioGroup aria-label={t('shell:accent')} orientation="horizontal" value={value} onChange={value=>onChange(value as ThemeAccent)} className="theme-accent-grid">
    {themeAccents.map(accent=><Radio key={accent.id} value={accent.id} className="theme-accent-option"><Radio.Content className="theme-accent-choice">
     <span aria-hidden="true" className="theme-accent-swatch" style={{'--swatch':accent.swatch} as CSSProperties}>{value===accent.id&&<Check size={19} strokeWidth={2.5}/>}</span>
     <Label>{t(`shell:${accent.id}`)}</Label>
    </Radio.Content></Radio>)}
   </RadioGroup>
   <p className="theme-accent-note">{t('shell:rememberImmediately')}</p>
  </Popover.Dialog></Popover.Content>
 </Popover>;
}

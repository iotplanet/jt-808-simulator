import type {ReactNode} from 'react';
import {Dropdown} from '@heroui/react/dropdown';
import {Description} from '@heroui/react/description';
import {Separator} from '@heroui/react/separator';
import {Check,Monitor,Moon,Sun} from 'lucide-react';
import {Button,Label} from './ui';
import type {ThemePreference} from './contracts';
import {ThemeAccentPicker} from './theme-accent-picker';
import type {ThemeAccent} from './theme-palette';
import {useWorkbenchTranslation} from './localization-react';
import {LanguagePicker} from './language-picker';

/** Shared toolbar; native window integration and CSS insets belong to the host. */
export function WorkbenchTitlebar({theme,onThemeChange,accent,onAccentChange,context,projectActions,actions}:{theme:ThemePreference;onThemeChange:(value:ThemePreference)=>void;accent:ThemeAccent;onAccentChange:(value:ThemeAccent)=>void;context?:string;projectActions?:ReactNode;actions?:ReactNode}){
 const {t}=useWorkbenchTranslation();
 const contextLabel=context??t('shell:manager');
 const themes=[['dark',t('shell:dark'),Moon],['light',t('shell:light'),Sun],['system',t('shell:system'),Monitor]] as const;
 const [,themeLabel,ThemeIcon]=themes.find(([value])=>value===theme)!;
 return <header className={`ide-titlebar${projectActions?' has-project-actions':''}`} data-tauri-drag-region="deep" aria-label={t('shell:toolbar')}>
  <div className="ide-brand" data-tauri-drag-region="deep"><img src="/app.svg" width="20" height="20" alt=""/><strong>JT808 Simulator</strong><span className="brand-context" title={contextLabel}>{contextLabel}</span></div>
  <div className="ide-title-actions" data-tauri-drag-region="false">{projectActions&&<>{projectActions}<Separator orientation="vertical" className="titlebar-action-divider"/></>}<LanguagePicker/><ThemeAccentPicker value={accent} onChange={onAccentChange}/><Dropdown><Button variant="ghost" isIconOnly aria-label={t('shell:theme')} title={t('shell:themeDescription',{name:themeLabel,note:theme==='system'?t('shell:systemNote'):''})}><ThemeIcon size={16}/></Button><Dropdown.Popover placement="bottom end"><Dropdown.Menu aria-label={t('shell:themeMode')} selectionMode="single" selectedKeys={[theme]} onAction={key=>onThemeChange(key as ThemePreference)}>{themes.map(([value,label,Icon])=><Dropdown.Item key={value} id={value} data-value={value} aria-label={label} textValue={label}><Icon size={15}/><span className="flex flex-col"><Label>{label}</Label>{value==='system'&&<Description>{t('shell:followSystem')}</Description>}</span>{theme===value&&<Check size={14}/>}</Dropdown.Item>)}</Dropdown.Menu></Dropdown.Popover></Dropdown>{actions}</div>
 </header>;
}

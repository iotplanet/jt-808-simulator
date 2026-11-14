import type {ReactNode} from 'react';
import {Dropdown} from '@heroui/react/dropdown';
import {Separator} from '@heroui/react/separator';
import {Check,Monitor,Moon,Sun,Waypoints} from 'lucide-react';
import {Button} from './ui';
import type {ThemePreference} from './contracts';
import {ThemeAccentPicker} from './theme-accent-picker';
import type {ThemeAccent} from './theme-palette';

/** Shared toolbar; native window integration and CSS insets belong to the host. */
export function WorkbenchTitlebar({theme,onThemeChange,accent,onAccentChange,context='模拟终端管理器',projectActions,actions}:{theme:ThemePreference;onThemeChange:(value:ThemePreference)=>void;accent:ThemeAccent;onAccentChange:(value:ThemeAccent)=>void;context?:string;projectActions?:ReactNode;actions?:ReactNode}){
 const themes=[['dark','经典深色',Moon],['light','明亮浅色',Sun],['system','跟随系统',Monitor]] as const;
 const [,themeLabel,ThemeIcon]=themes.find(([value])=>value===theme)!;
 return <header className={`ide-titlebar${projectActions?' has-project-actions':''}`} data-tauri-drag-region="deep" aria-label="工作台工具栏">
  <div className="ide-brand" data-tauri-drag-region="deep"><Waypoints size={18}/><strong>JT808 Simulator</strong><span className="brand-context" title={context}>{context}</span></div>
  <div className="ide-title-actions" data-tauri-drag-region="false">{projectActions&&<>{projectActions}<Separator orientation="vertical" className="titlebar-action-divider"/></>}<ThemeAccentPicker value={accent} onChange={onAccentChange}/><Dropdown><Button variant="ghost" isIconOnly aria-label="主题" title={`主题：${themeLabel}`}><ThemeIcon size={16}/></Button><Dropdown.Popover placement="bottom end"><Dropdown.Menu aria-label="主题模式" selectionMode="single" selectedKeys={[theme]} onAction={key=>onThemeChange(key as ThemePreference)}>{themes.map(([value,label,Icon])=><Dropdown.Item key={value} id={value} data-value={value} textValue={label}><Icon size={15}/>{label}{theme===value&&<Check size={14}/>}</Dropdown.Item>)}</Dropdown.Menu></Dropdown.Popover></Dropdown>{actions}</div>
 </header>;
}

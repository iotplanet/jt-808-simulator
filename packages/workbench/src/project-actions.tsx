import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {Dropdown} from '@heroui/react/dropdown';
import {Header} from '@heroui/react/header';
import {Separator} from '@heroui/react/separator';
import {Tooltip} from '@heroui/react/tooltip';
import {Check,ClipboardCheck,Copy,Ellipsis,FileDown,Play,Save,Square,Trash2} from 'lucide-react';
import {Button,Label} from './ui';

interface ProjectActionsProps {
 busy:boolean;canSave:boolean;dirty:boolean;running:boolean;selectionCount:number;revision:number;
 onSave:()=>void;onStart:()=>void;onStop:()=>void;onPreview:()=>void;onExport:()=>void;onCopy:()=>void;onDelete:()=>void;
}

/** Only frequent actions stay visible; control scope remains explicit for groups. */
export function ProjectActions({busy,canSave,dirty,running,selectionCount,revision,onSave,onStart,onStop,onPreview,onExport,onCopy,onDelete}:ProjectActionsProps){
 useWorkbenchTranslation();
 const scope=selectionCount?t('shell:selectedProjects',{count:selectionCount}):t('shell:currentProject');
 return <div className="titlebar-project-actions" role="toolbar" aria-label={t('projects:actions')} data-tauri-drag-region="false">
  <Tooltip delay={350}><Button className="titlebar-save-button" variant={dirty?'secondary':'tertiary'} tone={dirty?'accent':undefined} aria-label={dirty?t('shell:saveDirty'):t('shell:save')} aria-description={dirty?t('shell:saveShortcut'):t('shell:noChanges')} isDisabled={busy||!canSave} onPress={onSave}>{dirty?<Save size={15}/>:<Check size={15}/>}<span className="titlebar-save-label">{dirty?t('shell:save'):t('shell:saved')}</span></Button><Tooltip.Content placement="bottom" showArrow><Tooltip.Arrow/>{t('shell:saveTooltip')}</Tooltip.Content></Tooltip>
  <Button variant={running?'danger':'primary'} tone={running?'danger':'success'} aria-label={running?t('shell:stop'):t('shell:startSaved')} title={running?t('shell:stopScope',{scope}):t('shell:startScope',{scope,revision:selectionCount?'':` r${revision}`})} isDisabled={busy} onPress={running?onStop:onStart}>{running?<Square size={13}/>:<Play size={13}/>}<span>{selectionCount?t(running?'shell:stopProjects':'shell:startProjects',{count:selectionCount}):t(running?'shell:stop':'shell:start')}</span></Button>
  <Dropdown><Button variant="ghost" isIconOnly aria-label={t('shell:moreProjectActions')} title={t('shell:moreProjectActions')} isDisabled={busy}><Ellipsis size={17}/></Button>
   <Dropdown.Popover placement="bottom end"><Dropdown.Menu aria-label={t('shell:moreProjectActions')} onAction={key=>{({preview:onPreview,start:onStart,stop:onStop,export:onExport,copy:onCopy,delete:onDelete} as Record<string,()=>void>)[String(key)]?.();}}>
    <Dropdown.Section aria-label={t('shell:scopeActions',{scope})}>
     <Header>{selectionCount?t('shell:selectedCount',{count:selectionCount}):t('shell:runActions')}</Header>
     <Dropdown.Item id="preview" textValue={selectionCount?t('shell:previewSelected'):t('shell:preview')}><ClipboardCheck size={15} className="text-accent"/><Label>{selectionCount?t('shell:previewSelected'):t('shell:preview')}</Label></Dropdown.Item>
     {running?<Dropdown.Item key="start" id="start" textValue={t('shell:startSaved')}><Play size={15} className="text-success-soft-foreground"/><Label className="text-success-soft-foreground">{t('shell:startSaved')}</Label></Dropdown.Item>:<Dropdown.Item key="stop" id="stop" textValue={t('shell:stop')} variant="danger"><Square size={15} className="text-danger"/><Label>{t('shell:stop')}</Label></Dropdown.Item>}
    </Dropdown.Section>
    <Separator/>
    <Dropdown.Section aria-label={t('shell:manageCurrent')}>
     <Header>{t('shell:currentProject')}</Header>
     <Dropdown.Item id="export" textValue={t('shell:exportProject')}><FileDown size={15} className="text-accent"/><Label>{t('shell:exportProject')}</Label></Dropdown.Item>
     <Dropdown.Item id="copy" textValue={t('shell:copyProject')}><Copy size={15} className="text-accent"/><Label>{t('shell:copyProject')}</Label></Dropdown.Item>
     <Dropdown.Item id="delete" textValue={t('shell:deleteProject')} variant="danger"><Trash2 size={15} className="text-danger"/><Label>{t('shell:deleteProjectDialog')}</Label></Dropdown.Item>
    </Dropdown.Section>
   </Dropdown.Menu></Dropdown.Popover>
  </Dropdown>
 </div>;
}

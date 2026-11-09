import {Dropdown} from '@heroui/react/dropdown';
import {Header} from '@heroui/react/header';
import {Separator} from '@heroui/react/separator';
import {ClipboardCheck,Copy,Ellipsis,FileDown,Play,Save,Square,Trash2} from 'lucide-react';
import {Button,Label} from './ui';

interface ProjectActionsProps {
 busy:boolean;canSave:boolean;dirty:boolean;running:boolean;selectionCount:number;revision:number;
 onSave:()=>void;onStart:()=>void;onStop:()=>void;onPreview:()=>void;onExport:()=>void;onCopy:()=>void;onDelete:()=>void;
}

/** Only frequent actions stay visible; control scope remains explicit for groups. */
export function ProjectActions({busy,canSave,dirty,running,selectionCount,revision,onSave,onStart,onStop,onPreview,onExport,onCopy,onDelete}:ProjectActionsProps){
 const scope=selectionCount?`${selectionCount} 个选中项目`:'当前项目';
 return <div className="titlebar-project-actions" role="toolbar" aria-label="项目操作" data-tauri-drag-region="false">
  <Button variant="ghost" tone="accent" isIconOnly aria-label={dirty?'保存 ●':'保存'} title="保存当前项目（⌘ / Ctrl + S）" isDisabled={busy||!canSave} onPress={onSave}><Save size={15}/></Button>
  <Button variant={running?'danger':'primary'} tone={running?'danger':'success'} aria-label={running?'停止':'启动已保存修订'} title={running?`停止${scope}`:`启动${scope}的已保存修订${selectionCount?'':` r${revision}`}；未保存草稿不参与运行`} isDisabled={busy} onPress={running?onStop:onStart}>{running?<Square size={13}/>:<Play size={13}/>}<span>{running?'停止':'启动'}{selectionCount?<> {selectionCount}<span className="project-action-unit"> 个项目</span></>:null}</span></Button>
  <Dropdown><Button variant="ghost" isIconOnly aria-label="更多项目操作" title="更多项目操作" isDisabled={busy}><Ellipsis size={17}/></Button>
   <Dropdown.Popover placement="bottom end"><Dropdown.Menu aria-label="更多项目操作" onAction={key=>{({preview:onPreview,start:onStart,stop:onStop,export:onExport,copy:onCopy,delete:onDelete} as Record<string,()=>void>)[String(key)]?.();}}>
    <Dropdown.Section aria-label={`${scope}的运行操作`}>
     <Header>{selectionCount?`选中 ${selectionCount} 个项目`:'运行操作'}</Header>
     <Dropdown.Item id="preview" textValue={selectionCount?'预检选中项目':'预检'}><ClipboardCheck size={15} className="text-accent"/><Label>{selectionCount?'预检选中项目':'预检'}</Label></Dropdown.Item>
     {running?<Dropdown.Item key="start" id="start" textValue="启动已保存修订"><Play size={15} className="text-success-soft-foreground"/><Label className="text-success-soft-foreground">启动已保存修订</Label></Dropdown.Item>:<Dropdown.Item key="stop" id="stop" textValue="停止" variant="danger"><Square size={15} className="text-danger"/><Label>停止</Label></Dropdown.Item>}
    </Dropdown.Section>
    <Separator/>
    <Dropdown.Section aria-label="当前项目的文件与管理操作">
     <Header>当前项目</Header>
     <Dropdown.Item id="export" textValue="导出项目"><FileDown size={15} className="text-accent"/><Label>导出项目</Label></Dropdown.Item>
     <Dropdown.Item id="copy" textValue="复制项目"><Copy size={15} className="text-accent"/><Label>复制项目</Label></Dropdown.Item>
     <Dropdown.Item id="delete" textValue="删除项目" variant="danger"><Trash2 size={15} className="text-danger"/><Label>删除项目…</Label></Dropdown.Item>
    </Dropdown.Section>
   </Dropdown.Menu></Dropdown.Popover>
  </Dropdown>
 </div>;
}

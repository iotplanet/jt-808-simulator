import {useState} from 'react';
import type {ReactNode} from 'react';
import {Tooltip} from '@heroui/react/tooltip';
import {Info} from 'lucide-react';
import {Button,Label} from './ui';
import './field-help.css';

/** Keep the help trigger beside the label so activating it never focuses or edits the input. */
export function FieldHelp({label,children}:{label:string;children:ReactNode}){
 const [open,setOpen]=useState(false);
 return <Tooltip delay={250} closeDelay={150} isOpen={open} onOpenChange={setOpen}>
  <Button slot={null} variant="ghost" isIconOnly className="field-help-trigger" aria-label={`${label}说明`} onPress={()=>setOpen(true)}><Info size={14}/></Button>
  <Tooltip.Content placement="top" showArrow className="field-help-content"><Tooltip.Arrow/><strong>{label}</strong>{children}</Tooltip.Content>
 </Tooltip>;
}

export function FieldHelpLabel({label,children,htmlFor}:{label:string;children:ReactNode;htmlFor?:string}){
 return <div className="field-help-label"><Label htmlFor={htmlFor}>{label}</Label><FieldHelp label={label}>{children}</FieldHelp></div>;
}

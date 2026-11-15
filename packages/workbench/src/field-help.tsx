import {useState} from 'react';
import type {ReactNode} from 'react';
import {Tooltip} from '@heroui/react/tooltip';
import {LabelContext} from 'react-aria-components';
import {Info} from 'lucide-react';
import {Button,Label} from './ui';
import './field-help.css';
import {useWorkbenchTranslation} from './localization-react';

/** Keep the help trigger beside the label so activating it never focuses or edits the input. */
export function FieldHelp({label,children}:{label:string;children:ReactNode}){
 const {t}=useWorkbenchTranslation();
 const [open,setOpen]=useState(false);
 return <Tooltip delay={250} closeDelay={150} isOpen={open} onOpenChange={setOpen}>
  <Button slot={null} variant="ghost" isIconOnly className="field-help-trigger" aria-label={t('common:fieldHelp',{label})} onPress={()=>setOpen(true)}><Info size={14}/></Button>
  <Tooltip.Content placement="top" showArrow className="field-help-content"><Tooltip.Arrow/><strong>{label}</strong>{children}</Tooltip.Content>
 </Tooltip>;
}

export function FieldHelpLabel({label,children,htmlFor,standalone=false}:{label:string;children:ReactNode;htmlFor?:string;standalone?:boolean}){
 const fieldLabel=<Label htmlFor={htmlFor}>{label}</Label>;
 // An explicit field aria-label can include its group; htmlFor preserves label clicks.
 return <div className="field-help-label">{standalone?<LabelContext.Provider value={{}}>{fieldLabel}</LabelContext.Provider>:fieldLabel}<FieldHelp label={label}>{children}</FieldHelp></div>;
}

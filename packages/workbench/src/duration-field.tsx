import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import type {ReactNode} from 'react';
import {TextField} from '@heroui/react/textfield';
import {InputGroup} from '@heroui/react/input-group';
import {FieldError} from '@heroui/react/field-error';
import {Label} from './ui';
import {UnitSuffix} from './unit-suffix';
import {FieldHelpLabel} from './field-help';
import {durationUnits,editDurationAmount,splitDurationText} from './duration-input';

/** One HeroUI input surface with a selectable unit suffix; the public value stays a string. */
export function DurationField({label,value,onChange,className='',help,error,isDisabled}:{label:string;value:string;onChange:(value:string)=>void;className?:string;help?:ReactNode;error?:string;isDisabled?:boolean}){
 useWorkbenchTranslation();
 const {amount,unit}=splitDurationText(value);
 return <TextField fullWidth variant="secondary" className={`duration-field ${className}`} value={amount} onChange={text=>onChange(editDurationAmount(text,unit))} isInvalid={Boolean(error)} isDisabled={isDisabled}>
  {help?<FieldHelpLabel label={label}>{help}</FieldHelpLabel>:<Label>{label}</Label>}
  <InputGroup fullWidth><InputGroup.Input inputMode="numeric" placeholder={t('common:enterDuration')}/><InputGroup.Suffix>
   <UnitSuffix label={label} unit={unit} units={durationUnits} onChange={next=>onChange(`${amount}${next}`)} isDisabled={isDisabled}/>
  </InputGroup.Suffix></InputGroup>
  {error&&<FieldError>{error}</FieldError>}
 </TextField>;
}

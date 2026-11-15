import {translate as t} from './localization.ts';
export const durationUnits=[{value:'ms',get label(){return t('common:date.fraction');}},{value:'s',get label(){return t('common:units.s');}},{value:'m',get label(){return t('common:units.m');}},{value:'h',get label(){return t('common:units.h');}}] as const;
export type DurationUnit=typeof durationUnits[number]['value'];

/** Keep duration digits as text, including leading zeroes and values beyond Number precision. */
export function splitDurationText(value:string):{amount:string;unit:DurationUnit}{
 const match=/^(.*?)(ms|s|m|h)$/s.exec(value);
 return match?{amount:match[1],unit:match[2] as DurationUnit}:{amount:value,unit:'s'};
}

/** Accept a pasted public duration too; incomplete input remains an editable draft. */
export function editDurationAmount(amount:string,unit:DurationUnit):string{
 return /^\d+(ms|s|m|h)$/.test(amount)?amount:`${amount}${unit}`;
}

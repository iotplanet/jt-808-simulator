export const durationUnits=[{value:'ms',label:'毫秒'},{value:'s',label:'秒'},{value:'m',label:'分钟'},{value:'h',label:'小时'}] as const;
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

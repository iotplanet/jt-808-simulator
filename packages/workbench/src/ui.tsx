import {useViewState,ViewStateScope} from './view-state';
import {Children,isValidElement,useId} from 'react';
import type {ComponentProps,HTMLAttributes,ReactNode} from 'react';
import {Button as HeroButton} from '@heroui/react/button';
import {Select as HeroSelect} from '@heroui/react/select';
import {ListBox} from '@heroui/react/list-box';
import {Checkbox as HeroCheckbox} from '@heroui/react/checkbox';
import {Label} from '@heroui/react/label';
import {Disclosure} from '@heroui/react/disclosure';

export {Input} from '@heroui/react/input';
export {Label} from '@heroui/react/label';
export {Link} from '@heroui/react/link';

/** HeroUI's small size suits the workbench; forms can explicitly choose medium.
 * Neutral actions use tertiary, while primary/secondary remain deliberate accents. */
export type ButtonTone='accent'|'success'|'warning'|'danger';
export function Button({className='',variant,size='sm',tone,...props}:ComponentProps<typeof HeroButton>&Pick<HTMLAttributes<HTMLButtonElement>,'title'>&{className?:string;tone?:ButtonTone}){
 const primary=className.split(' ').includes('primary');
 const danger=className.split(' ').includes('danger');
 return <HeroButton {...props} type={props.type??'button'} className={`wb-button ${className}`} data-tone={tone} size={size} variant={variant??(primary?'primary':danger?'danger':tone==='danger'?'danger-soft':tone?'secondary':'tertiary')}/>;
}
function textOf(children:ReactNode):string{return Children.toArray(children).map(child=>isValidElement<{children?:ReactNode}>(child)?textOf(child.props.children):String(child)).join('');}
interface OptionProps {value?:string|number;disabled?:boolean;children?:ReactNode}
/** Declarative option data consumed by Select, never rendered as native options. */
export function SelectOption(_props:OptionProps){return null;}
export function Select({children,value,onValueChange,disabled,className='',...props}:{children:ReactNode;value:string|number;'aria-label':string;onValueChange:(value:string)=>void;disabled?:boolean;className?:string;id?:string;name?:string;title?:string;variant?:ComponentProps<typeof HeroSelect>['variant']}){
 const options=Children.toArray(children).filter(isValidElement<OptionProps>).map(option=>({value:String(option.props.value??textOf(option.props.children)),label:option.props.children,disabled:option.props.disabled}));
 return <HeroSelect {...props} className={`wb-select ${className}`} value={`option:${value}`} onChange={key=>onValueChange(String(key??'').replace(/^option:/,''))} isDisabled={disabled}>
  <HeroSelect.Trigger aria-label={props['aria-label']}><HeroSelect.Value/><HeroSelect.Indicator/></HeroSelect.Trigger>
  <HeroSelect.Popover className="wb-select-popover"><ListBox aria-label={props['aria-label']}>{options.map(option=><ListBox.Item key={option.value} id={`option:${option.value}`} data-value={option.value} textValue={textOf(option.label)} isDisabled={option.disabled}>{option.label}</ListBox.Item>)}</ListBox></HeroSelect.Popover>
 </HeroSelect>;
}
export function Checkbox({children,label,checked,onChange,disabled,className='',variant}:{children?:ReactNode;label:string;checked:boolean;onChange:(selected:boolean)=>void;disabled?:boolean;className?:string;variant?:ComponentProps<typeof HeroCheckbox>['variant']}){
 return <HeroCheckbox variant={variant} className={`wb-checkbox ${className}`} aria-label={label} isSelected={checked} onChange={onChange} isDisabled={disabled}><HeroCheckbox.Content aria-label={label}><HeroCheckbox.Control><HeroCheckbox.Indicator/></HeroCheckbox.Control>{children&&<Label>{children}</Label>}</HeroCheckbox.Content></HeroCheckbox>;
}
export function Details({stateId,summary,actions,children,defaultOpen=false,className='',keepMounted=false}:{stateId?:string;summary:ReactNode;actions?:ReactNode;children:ReactNode;defaultOpen?:boolean;className?:string;keepMounted?:boolean}){
 const generated=useId(),identity=stateId??generated;
 const [expanded,setExpanded]=useViewState(`details:${identity}`,defaultOpen);
 return <Disclosure className={`wb-details ${className}`} isExpanded={expanded} onExpandedChange={setExpanded}><Disclosure.Heading><Disclosure.Trigger><Disclosure.Indicator/>{summary}</Disclosure.Trigger>{actions}</Disclosure.Heading><Disclosure.Content><Disclosure.Body>{(expanded||keepMounted)&&<ViewStateScope name={`details:${identity}`}>{children}</ViewStateScope>}</Disclosure.Body></Disclosure.Content></Disclosure>;
}

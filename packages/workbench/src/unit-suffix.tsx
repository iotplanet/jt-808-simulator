import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {Dropdown} from '@heroui/react/dropdown';
import {ChevronDown} from 'lucide-react';
import {Button} from './ui';

/** Menu text must not register as the enclosing TextField label through portal context. */
export function UnitSuffix({label,unit,units,onChange,isDisabled}:{label:string;unit:string;units:readonly {value:string;label:string}[];onChange:(unit:string)=>void;isDisabled?:boolean}){
 useWorkbenchTranslation();
 return <Dropdown><Button variant="ghost" className="text-muted" aria-label={t('common:unitLabel',{label})} title={t('common:selectUnit')} isDisabled={isDisabled}>{unit}<ChevronDown size={12}/></Button>
  <Dropdown.Popover placement="bottom end"><Dropdown.Menu aria-label={t('common:unitLabel',{label})} selectionMode="single" selectedKeys={[unit]} onAction={key=>{if(units.some(item=>item.value===key))onChange(String(key));}}>
   {units.map(item=><Dropdown.Item key={item.value} id={item.value} data-value={item.value} textValue={`${item.label}（${item.value}）`}><span>{item.label}（{item.value}）</span><Dropdown.ItemIndicator/></Dropdown.Item>)}
  </Dropdown.Menu></Dropdown.Popover>
 </Dropdown>;
}

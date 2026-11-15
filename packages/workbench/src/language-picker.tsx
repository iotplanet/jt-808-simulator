import {Dropdown} from '@heroui/react/dropdown';
import {Check,Languages} from 'lucide-react';
import {Button,Label} from './ui';
import {isWorkbenchLanguage,languages,selectWorkbenchLanguage} from './localization';
import {useWorkbenchTranslation} from './localization-react';

export function LanguagePicker(){
 const {t,language}=useWorkbenchTranslation();
 return <Dropdown><Button variant="ghost" isIconOnly aria-label={t('shell:language')} title={t('shell:language')}><Languages size={16}/></Button>
  <Dropdown.Popover placement="bottom end"><Dropdown.Menu aria-label={t('shell:language')} selectionMode="single" selectedKeys={[language]} onAction={key=>{if(isWorkbenchLanguage(key))selectWorkbenchLanguage(key);}}>
   {languages.map(item=><Dropdown.Item key={item.id} id={item.id} textValue={item.name} lang={item.id}><Label>{item.name}</Label>{item.id===language&&<Check size={14}/>}</Dropdown.Item>)}
  </Dropdown.Menu></Dropdown.Popover>
 </Dropdown>;
}

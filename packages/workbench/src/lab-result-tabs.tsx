import {useEffect,useRef} from 'react';
import {Tabs} from '@heroui/react/tabs';
import {Activity,FilePlus2,Pin,X} from 'lucide-react';
import type {LabDocument} from './lab-documents';
import type {Lab} from './use-protocol-lab';
import {useWorkbenchTranslation} from './localization-react';
import {codecTemplate} from './codec-templates';
import {Button} from './ui';

type Props={lab:Lab;doc:LabDocument};

export function PinResult({lab,doc}:Props){
 const {t}=useWorkbenchTranslation();
 return <Button isIconOnly variant="ghost" className="lab-pin" aria-label={t('lab:pin')} title={t('lab:pinHint')} onPress={()=>{
  if(doc.pin()==='full')lab.warn(t('lab:pinFull'));
  else lab.update();
 }}><Pin size={15}/></Button>;
}

export function LabResultTabs({lab,doc}:Props){
 const {t}=useWorkbenchTranslation();
 const list=useRef<HTMLDivElement>(null);
 const active=doc.selectedPin;
 const selected=String(active?.id??doc.liveId);
 useEffect(()=>{
  const scroller=list.current?.parentElement;
  const tab=list.current?.querySelector('[aria-selected="true"]');
  if(!scroller||!tab)return;
  const viewport=scroller.getBoundingClientRect(),item=tab.getBoundingClientRect();
  if(item.left<viewport.left)scroller.scrollLeft+=item.left-viewport.left;
  else if(item.right>viewport.right)scroller.scrollLeft+=item.right-viewport.right;
 },[selected,doc.pins.length,doc.hasLive]);
 if(!doc.pins.length)return null;
 return <div className="lab-results">
  <Tabs variant="secondary" selectedKey={selected} onSelectionChange={key=>{
   doc.selectedPin=doc.pins.find(pin=>String(pin.id)===key);
   lab.update();
  }}>
   <Tabs.ListContainer className="project-tabs-container workspace-document-bar"><Tabs.List ref={list} aria-label={t('lab:resultTabs')}>
    {doc.pins.map(pin=>{
     const id=pin.result?.inspection.header.messageId;
     const code=id===undefined?t('codec:diagnose.title'):'0x'+id.toString(16).toUpperCase().padStart(4,'0');
     const label='#'+pin.id+' · '+code;
     const title=[label,id!==undefined&&codecTemplate(id)?.title,pin.source.version].filter(Boolean).join(' · ');
     return <Tabs.Tab key={pin.id} id={String(pin.id)} aria-label={label}>
      <Tabs.Indicator/><Pin size={13}/><span title={title}>{label}</span>
      <Button isIconOnly variant="ghost" aria-label={t('lab:closePin',{label})} title={t('lab:closePin',{label})}
       onPress={()=>{doc.removePin(pin);lab.update();}}><X size={12}/></Button>
     </Tabs.Tab>;
    })}
    {doc.hasLive&&<Tabs.Tab id={String(doc.liveId)}><Tabs.Indicator/><Activity size={13}/>{t('lab:live')}</Tabs.Tab>}
   </Tabs.List></Tabs.ListContainer>
  </Tabs>
  {active&&<Button isIconOnly variant="ghost" aria-label={t('lab:sourceCopy')} title={t('lab:sourceCopy')}
   onPress={()=>lab.create(active.source,undefined,undefined,true)}><FilePlus2 size={15}/></Button>}
 </div>;
}

import {useState} from 'react';
import {Modal} from '@heroui/react/modal';
import metadata from '../package.json' with {type:'json'};
import {Avatar} from '@heroui/react/avatar';
import {Dropdown} from '@heroui/react/dropdown';
import {Header} from '@heroui/react/header';
import {ChevronDown,Info,LogOut,Pencil} from 'lucide-react';
import {Button,Label} from './ui';
import {useWorkbenchTranslation} from './localization-react';

export function AccountMenu({username,onPassword,onLogout}:{username:string;onPassword:()=>void;onLogout:()=>void}){
 const {t}=useWorkbenchTranslation();
 const [about,setAbout]=useState(false);
 const initial=Array.from(username)[0]?.toLocaleUpperCase()||'U';
 return <><Dropdown>
  <Button variant="tertiary" className="account-name-button" aria-label={t('auth:namedAccountMenu',{username})}>
   <Avatar size="sm" color="accent" variant="soft" className="account-avatar" aria-hidden="true"><Avatar.Fallback>{initial}</Avatar.Fallback></Avatar>
   <span className="account-display-name">{username}</span><ChevronDown size={12} aria-hidden="true"/>
  </Button>
  <Dropdown.Popover placement="bottom end" className="account-menu-popover"><Dropdown.Menu aria-label={t('auth:accountMenu')} onAction={key=>{if(key==='about')setAbout(true);else if(key==='password')onPassword();else if(key==='logout')onLogout();}}>
   <Dropdown.Section aria-label={t('auth:accountActions')}>
    <Header className="account-menu-heading"><span className="account-menu-caption">{t('auth:currentAccount')}</span><span className="account-menu-name">{username}</span></Header>
    <Dropdown.Item id="password" textValue={t('auth:changePassword')}><Pencil size={15}/><Label>{t('auth:changePassword')}</Label></Dropdown.Item>
    <Dropdown.Item id="about" textValue={t('auth:about')}><Info size={15}/><Label>{t('auth:about')}</Label></Dropdown.Item>
    <Dropdown.Item id="logout" textValue={t('auth:logout')}><LogOut size={15} className="text-warning-soft-foreground"/><Label className="text-warning-soft-foreground">{t('auth:logout')}</Label></Dropdown.Item>
   </Dropdown.Section>
  </Dropdown.Menu></Dropdown.Popover>
 </Dropdown>
 {about&&<Modal.Backdrop isOpen onOpenChange={setAbout} className="project-modal-backdrop">
  <Modal.Container><Modal.Dialog className="project-dialog" aria-label={t('auth:about')}>
   <div className="flex items-center gap-3"><img src="/app.svg" width="52" height="52" alt=""/>
    <div><h2>JT808 Simulator</h2><p>{t('auth:version')} {metadata.version} · Apache-2.0</p></div>
   </div>
   <p>{t('auth:licenses')} · LICENSE · NOTICE · LICENSES · THIRD_PARTY_NOTICES.md</p>
   <Button onPress={()=>setAbout(false)}>{t('common:close')}</Button>
  </Modal.Dialog></Modal.Container>
 </Modal.Backdrop>}</>;
}

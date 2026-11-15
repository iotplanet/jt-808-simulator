import {createContext,useCallback,useContext,useEffect,useMemo,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {Toast} from '@heroui/react/toast';
import {hostError} from './contracts';
import type {SimulatorError} from './contracts';
import './workbench-notifications.css';
import {diagnosticPresentation} from './diagnostic-presentation';
import {message,resolveMessage,type LocalizedMessage} from './localization';
import {useWorkbenchTranslation} from './localization-react';

export type NotificationKind='success'|'error'|'warning'|'info';
export interface WorkbenchNotification {id:number;at:string;kind:NotificationKind;message:string;detail?:string}
interface NotificationOptions {title?:LocalizedMessage;detail?:string;showToast?:boolean;action?:{label:LocalizedMessage;onPress:()=>void};diagnostic?:SimulatorError}
interface ToastContent {kind:NotificationKind;title?:LocalizedMessage;message:LocalizedMessage;detail?:string;diagnostic?:SimulatorError;action?:NotificationOptions['action']}
interface StoredNotification extends ToastContent {id:number;at:string}
const variants={success:'success',error:'danger',warning:'warning',info:'accent'} as const;
const timeouts:Record<NotificationKind,number>={success:5000,error:0,warning:8000,info:5000};
const bounded=(text:string)=>text.length>8192?`${text.slice(0,8192)}…`:text;
const boundMessage=(value:LocalizedMessage):LocalizedMessage=>typeof value==='string'?bounded(value):value;
export function errorNotification(error:SimulatorError){return diagnosticPresentation(error);}
function presentation(content:ToastContent){
 const diagnostic=content.diagnostic?diagnosticPresentation(content.diagnostic):undefined;
 return {title:resolveMessage(content.title??diagnostic?.title??message(`notifications:titles.${content.kind}`)),message:diagnostic?.message??resolveMessage(content.message),detail:content.detail??diagnostic?.detail};
}
interface NotificationContextValue {
 items:WorkbenchNotification[];clear:()=>void;
 notify:(kind:NotificationKind,message:LocalizedMessage,options?:NotificationOptions)=>void;
 reportError:(error:unknown,options?:NotificationOptions)=>void;
}
const NotificationContext=createContext<NotificationContextValue|null>(null);
export const useWorkbenchNotifications=()=>useContext(NotificationContext);

/** The account owns a bounded queue of semantic messages, independent of locale. */
export function WorkbenchNotificationProvider({children}:{children:ReactNode}){
 const {t,language}=useWorkbenchTranslation();
 const [stored,setStored]=useState<StoredNotification[]>([]);
 const queue=useMemo(()=>new Toast.Queue<ToastContent>({maxVisibleToasts:3}),[]);
 const sequence=useRef(0),keys=useRef<string[]>([]),active=useRef(new Map<string,string>());
 useEffect(()=>()=>queue.destroy(),[queue]);
 const notify=useCallback((kind:NotificationKind,value:LocalizedMessage,options:NotificationOptions={})=>{
  if(!value)return;
  const content:ToastContent={kind,title:options.title,message:boundMessage(value),...(options.detail?{detail:bounded(options.detail)}:{}),diagnostic:options.diagnostic,action:options.action};
  setStored(previous=>[...previous.slice(-99),{...content,id:++sequence.current,at:new Date().toISOString()}]);
  if(options.showToast===false)return;
  const signature=JSON.stringify([kind,content.title,content.message,content.diagnostic]),existing=active.current.get(signature);
  if(existing&&queue.update(existing,content,{timeout:timeouts[kind]}))return;
  while(keys.current.length>=3)queue.close(keys.current.shift()!);
  const key=queue.add(content,{timeout:timeouts[kind],onClose:()=>{keys.current=keys.current.filter(value=>value!==key);if(active.current.get(signature)===key)active.current.delete(signature);}});
  keys.current.push(key);active.current.set(signature,key);
 },[queue]);
 const reportError=useCallback((error:unknown,options:NotificationOptions={})=>notify('error',message('diagnostics:title'),{...options,diagnostic:hostError(error).detail}),[notify]);
 const clear=useCallback(()=>setStored([]),[]);
 const items=useMemo(()=>stored.map(item=>{const text=presentation(item);return {id:item.id,at:item.at,kind:item.kind,message:`${text.title} · ${text.message}`,...(text.detail?{detail:text.detail}:{})};}),[stored,language]);
 const value=useMemo(()=>({items,notify,reportError,clear}),[items,notify,reportError,clear]);
 return <NotificationContext value={value}>{children}<Toast.Provider queue={queue} placement="bottom" width="min(540px, calc(100vw - 32px))" className="workbench-notifications" aria-label={t('notifications:region')}>
  {({toast})=>{const text=presentation(toast.content);return <Toast toast={toast} variant={variants[toast.content.kind]}>
   <Toast.Indicator variant={variants[toast.content.kind]}/>
   <Toast.Content role={toast.content.kind==='error'?'alert':'status'}><Toast.Title>{text.title}</Toast.Title><Toast.Description>{text.message}</Toast.Description></Toast.Content>
   {toast.content.action&&<Toast.ActionButton variant="tertiary" onPress={()=>{toast.content.action!.onPress();queue.close(toast.key);}}>{resolveMessage(toast.content.action.label)}</Toast.ActionButton>}
   <Toast.CloseButton aria-label={t('notifications:close')}/>
  </Toast>;}}
 </Toast.Provider></NotificationContext>;
}

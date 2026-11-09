import {createContext,useCallback,useContext,useEffect,useMemo,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {Toast} from '@heroui/react/toast';
import {hostError} from './contracts';
import type {SimulatorError} from './contracts';
import './workbench-notifications.css';

export type NotificationKind='success'|'error'|'warning'|'info';
export interface WorkbenchNotification {id:number;at:string;kind:NotificationKind;message:string;detail?:string}
interface NotificationOptions {title?:string;detail?:string;showToast?:boolean;action?:{label:string;onPress:()=>void}}
interface ToastContent {kind:NotificationKind;title:string;message:string;action?:NotificationOptions['action']}
const titles:Record<NotificationKind,string>={success:'操作成功',error:'操作未完成',warning:'请留意',info:'提示'};
const variants={success:'success',error:'danger',warning:'warning',info:'accent'} as const;
const timeouts:Record<NotificationKind,number>={success:5000,error:0,warning:8000,info:5000};
const bounded=(text:string)=>text.length>8192?`${text.slice(0,8192)}…`:text;

export function errorNotification(error:SimulatorError){
 const recovery=error.path?.startsWith('execution.recovery')||error.message==='automatic running requires a valid, independently prepared recovery entry';
 const title=recovery?'请配置自动恢复场景':error.category==='conflict'?'配置或操作发生冲突':error.category==='configuration'?'请检查项目配置':error.category==='network'?'网络操作失败':error.category==='timeout'?'操作超时':'操作未完成';
 const message=recovery?'项目已开启“宿主启动时自动运行”，但恢复入口尚未就绪。使用公共或自定义场景时，请在“运行与恢复”中配置可独立执行的恢复场景；暂不需要自动恢复，也可在项目概览关闭该开关。':error.message+(error.category==='conflict'?'；草稿仍保留，可比较最新修订后再保存。':'');
 return {title,message,detail:[`${error.category} · ${error.message}`,error.path?`字段：${error.path}`:''].filter(Boolean).join('\n'),recovery};
}

interface NotificationContextValue {
 items:WorkbenchNotification[];
 clear:()=>void;
 notify:(kind:NotificationKind,message:string,options?:NotificationOptions)=>void;
 reportError:(error:unknown,options?:NotificationOptions)=>void;
}
const NotificationContext=createContext<NotificationContextValue|null>(null);
export const useWorkbenchNotifications=()=>useContext(NotificationContext);

/** One account owns its toast queue and bounded, session-only notification history. */
export function WorkbenchNotificationProvider({children}:{children:ReactNode}){
 const [items,setItems]=useState<WorkbenchNotification[]>([]);
 const queue=useMemo(()=>new Toast.Queue<ToastContent>({maxVisibleToasts:3}),[]);
 const sequence=useRef(0),keys=useRef<string[]>([]),active=useRef(new Map<string,string>());
 useEffect(()=>()=>queue.destroy(),[queue]);
 const notify=useCallback((kind:NotificationKind,message:string,options:NotificationOptions={})=>{
  if(!message)return;
  const title=options.title??titles[kind],text=bounded(message),detail=options.detail?bounded(options.detail):undefined;
  const item={id:++sequence.current,at:new Date().toISOString(),kind,message:`${title} · ${text}`,...(detail?{detail}:{})};
  setItems(previous=>[...previous.slice(-99),item]);
  if(options.showToast===false)return;
  const content={kind,title,message:text,action:options.action},signature=`${kind}:${title}:${text}`;
  // Repeated connection errors update one toast rather than growing the stack.
  const existing=active.current.get(signature);
  if(existing&&queue.update(existing,content,{timeout:timeouts[kind]}))return;
  while(keys.current.length>=3)queue.close(keys.current.shift()!);
  const key=queue.add(content,{timeout:timeouts[kind],onClose:()=>{keys.current=keys.current.filter(value=>value!==key);if(active.current.get(signature)===key)active.current.delete(signature);}});
  keys.current.push(key);active.current.set(signature,key);
 },[queue]);
 const reportError=useCallback((error:unknown,options:NotificationOptions={})=>{
  const feedback=errorNotification(hostError(error).detail);
  notify('error',feedback.message,{...feedback,...options});
 },[notify]);
 const clear=useCallback(()=>setItems([]),[]);
 const value=useMemo(()=>({items,notify,reportError,clear}),[items,notify,reportError,clear]);
 return <NotificationContext value={value}>{children}<Toast.Provider queue={queue} placement="bottom" width="min(540px, calc(100vw - 32px))" className="workbench-notifications" aria-label="操作通知">
  {({toast})=><Toast toast={toast} variant={variants[toast.content.kind]}>
   <Toast.Indicator variant={variants[toast.content.kind]}/>
   <Toast.Content role={toast.content.kind==='error'?'alert':'status'}><Toast.Title>{toast.content.title}</Toast.Title><Toast.Description>{toast.content.message}</Toast.Description></Toast.Content>
   {toast.content.action&&<Toast.ActionButton variant="tertiary" onPress={()=>{toast.content.action!.onPress();queue.close(toast.key);}}>{toast.content.action.label}</Toast.ActionButton>}
   <Toast.CloseButton aria-label="关闭通知"/>
  </Toast>}
 </Toast.Provider></NotificationContext>;
}

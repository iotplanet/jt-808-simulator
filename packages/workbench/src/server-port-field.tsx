import {useEffect,useRef,useState} from 'react';
import {TextField} from '@heroui/react/textfield';
import {InputGroup} from '@heroui/react/input-group';
import {Description} from '@heroui/react/description';
import {Spinner} from '@heroui/react/spinner';
import {PlugZap} from 'lucide-react';
import type {ServerProbeResult} from './contracts';
import {hostError} from './contracts';
import type {ProjectAdapter} from './project-contracts';
import {Button,Label} from './ui';

const feedback={
 tcpConnected:{tone:'success',label:'TCP 连接测试通过',note:'测试连接已关闭，未发送 808 报文。'},
 udpResponded:{tone:'success',label:'已收到 UDP 响应',note:'目标对探测数据报作出了响应。'},
 udpUnconfirmed:{tone:'warning',label:'已发送，连通性未确认',note:'UDP 没有握手，未收到响应不代表端口不通。'},
 connectionRefused:{tone:'error',label:'目标拒绝连接',note:'请检查目标服务是否监听此端口。'},
 resolveFailed:{tone:'error',label:'主机解析失败',note:'请检查主机名及执行端的 DNS 配置。'},
 timedOut:{tone:'warning',label:'测试超时',note:'请检查目标地址、网络及防火墙配置。'},
 failed:{tone:'error',label:'测试失败',note:'执行端无法完成本次网络探测。'},
} as const;

/** Results belong to an exact draft endpoint; late responses cannot label new input. */
export function ServerPortField({adapter,host,transport,value,onChange,disabled}:{adapter:ProjectAdapter;host:string;transport:'tcp'|'udp';value:string;onChange:(value:string)=>void;disabled:boolean}){
 const label=`${transport.toUpperCase()} 端口`,key=`${host}\0${value}`,sequence=useRef(0);
 const [test,setTest]=useState<{key:string;pending?:boolean;result?:ServerProbeResult;error?:string}>();
 useEffect(()=>{sequence.current++;setTest(undefined);return()=>{sequence.current++;};},[adapter,host,value]);
 const current=test?.key===key?test:undefined;
 const valid=Boolean(host.trim())&&/^\d+$/.test(value)&&Number(value)>0&&Number(value)<=65535;
 const probe=async()=>{
  if(!valid||disabled||current?.pending)return;
  const request=++sequence.current;setTest({key,pending:true});
  try{const result=await adapter.call('serverProbe',{host,port:Number(value),transport});if(sequence.current===request)setTest({key,result});}
  catch(error){if(sequence.current===request)setTest({key,error:hostError(error).message});}
 };
 const result=current?.result,presentation=result&&feedback[result.status];
 return <TextField className="shared-server-port" fullWidth variant="primary" value={value} onChange={onChange} isDisabled={disabled}>
  <Label>{label}</Label>
  <InputGroup fullWidth><InputGroup.Input inputMode="numeric" placeholder={transport==='tcp'?'例如 3927':'例如 3721'}/><InputGroup.Suffix><Button variant="ghost" tone="accent" aria-label={`测试 ${label}`} isPending={Boolean(current?.pending)} isDisabled={disabled||!valid||Boolean(current?.pending)} onPress={()=>void probe()}>{current?.pending?<Spinner size="sm"/>:<PlugZap size={14}/>}测试</Button></InputGroup.Suffix></InputGroup>
  {(current?.pending||presentation||current?.error)&&<Description className="shared-server-probe" role="status" aria-live="polite">
   {current?.pending?'执行端正在测试…':presentation&&result?<><span className={presentation.tone} title={result.detail??result.remoteAddress??undefined}>{presentation.label}<span className="shared-server-probe-duration"> · {result.durationMs} ms</span></span><span>{presentation.note}</span></>:<span className="error">{current?.error}</span>}
  </Description>}
 </TextField>;
}

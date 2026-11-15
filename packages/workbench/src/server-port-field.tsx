import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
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
 tcpConnected:{tone:'success',get label(){return t('scenarios:probe.connected');},get note(){return t('scenarios:probe.closed');}},
 udpResponded:{tone:'success',get label(){return t('scenarios:probe.udpResponse');},get note(){return t('scenarios:probe.udpResponseNote');}},
 udpUnconfirmed:{tone:'warning',get label(){return t('scenarios:probe.unconfirmed');},get note(){return t('scenarios:probe.udpNote');}},
 connectionRefused:{tone:'error',get label(){return t('scenarios:probe.refused');},get note(){return t('scenarios:probe.refusedNote');}},
 resolveFailed:{tone:'error',get label(){return t('scenarios:probe.resolveFailed');},get note(){return t('scenarios:probe.resolveNote');}},
 timedOut:{tone:'warning',get label(){return t('scenarios:probe.timedOut');},get note(){return t('scenarios:probe.timeoutNote');}},
 failed:{tone:'error',get label(){return t('scenarios:probe.failed');},get note(){return t('scenarios:probe.failedNote');}},
} as const;

/** Results belong to an exact draft endpoint; late responses cannot label new input. */
export function ServerPortField({adapter,host,transport,value,onChange,disabled}:{adapter:ProjectAdapter;host:string;transport:'tcp'|'udp';value:string;onChange:(value:string)=>void;disabled:boolean}){
 useWorkbenchTranslation();
 const label=t('scenarios:probe.port',{transport:transport.toUpperCase()}),key=`${host}\0${value}`,sequence=useRef(0);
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
  <InputGroup fullWidth><InputGroup.Input inputMode="numeric" placeholder={transport==='tcp'?t('scenarios:probe.tcpExample'):t('scenarios:probe.udpExample')}/><InputGroup.Suffix><Button variant="ghost" tone="accent" aria-label={t('scenarios:probe.testNamed',{label:label})} isPending={Boolean(current?.pending)} isDisabled={disabled||!valid||Boolean(current?.pending)} onPress={()=>void probe()}>{current?.pending?<Spinner size="sm"/>:<PlugZap size={14}/>}{t('scenarios:probe.test')}</Button></InputGroup.Suffix></InputGroup>
  {(current?.pending||presentation||current?.error)&&<Description className="shared-server-probe" role="status" aria-live="polite">
   {current?.pending?t('scenarios:probe.pending'):presentation&&result?<><span className={presentation.tone} title={result.detail??result.remoteAddress??undefined}>{presentation.label}<span className="shared-server-probe-duration"> · {result.durationMs} ms</span></span><span>{presentation.note}</span></>:<span className="error">{current?.error}</span>}
  </Description>}
 </TextField>;
}

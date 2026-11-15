import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {InlineAlert} from './inline-alert';
import {memo,useEffect,useMemo,useRef,useState} from 'react';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {Popover} from '@heroui/react/popover';
import {Tabs} from '@heroui/react/tabs';
import {CalendarDays,Info,RefreshCw} from 'lucide-react';
import type {ProjectAdapter} from './project-contracts';
import {Button,Select,SelectOption} from './ui';
import {hostError} from './contracts';
import {formatDateTime} from './display-time';
import {dashboardCount as count} from './dashboard-model';
import {activityDays,activityLevel,activityMetrics,activityRanges,activityValue,activityWindow,type ActivityCell,type ActivityData,type ActivityDay,type ActivityMetric,type ActivityRange} from './dashboard-activity-model';
import './dashboard-activity.css';

function cellLabel(cell:ActivityCell){
 const c=cell.counts;
 return `${cell.date} ${String(cell.hour).padStart(2,'0')}:00–${String(cell.hour+1).padStart(2,'0')}:00 · ${cell.future?t('dashboard:future'):t('dashboard:hourValues',{sent:count(c.sentFrames),received:count(c.receivedFrames),starts:count(c.starts),failed:count(c.failedOperations),timeouts:count(c.timedOutOperations),missing:cell.hasMetrics?'':`; ${t('dashboard:noMetrics')}`})}`;
}
const ActivityGrid=memo(function ActivityGrid({days,metric,max,onInspect}:{days:ActivityDay[];metric:ActivityMetric;max:bigint;onInspect:(key:string|undefined)=>void}){
 useWorkbenchTranslation();
 return <div className="dashboard-activity-scroll"><div className="dashboard-activity-grid" role="group" aria-label={t('dashboard:activityGrid')}><div className="dashboard-activity-hours" aria-hidden="true"><span>{t('dashboard:dateHour')}</span>{Array.from({length:24},(_,hour)=><span key={hour}>{String(hour).padStart(2,'0')}</span>)}</div>{days.map(day=><div className="dashboard-activity-day" key={day.date}><time dateTime={day.date}>{day.date.slice(5)}</time>{day.cells.map(cell=><button key={cell.hour} type="button" className="dashboard-activity-cell" data-level={activityLevel(activityValue(cell.counts,metric),max)} data-empty={!cell.hasMetrics&&activityValue(cell.counts,metric)===0n?'true':undefined} disabled={cell.future} aria-label={cellLabel(cell)} title={cellLabel(cell)} onFocus={()=>onInspect(`${cell.date}/${cell.hour}`)} onBlur={()=>onInspect(undefined)} onMouseEnter={()=>onInspect(`${cell.date}/${cell.hour}`)} onMouseLeave={()=>onInspect(undefined)}/>)}</div>)}</div></div>;
});
export const DashboardActivity=memo(function DashboardActivity({adapter,onError}:{adapter:ProjectAdapter;onError:(e:unknown)=>void}){
 useWorkbenchTranslation();
 const [range,setRange]=useState<ActivityRange>('week'),[metric,setMetric]=useState<ActivityMetric>('traffic');
 const [result,setResult]=useState<{adapter:ProjectAdapter;range:ActivityRange;data:ActivityData}>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [focus,setFocus]=useState<string>();const generation=useRef(0),pending=useRef(false),rangeEpoch=useRef(0);
 useEffect(()=>{generation.current++;setResult(undefined);setError('');setBusy(false);pending.current=false;return()=>{generation.current++;};},[adapter]);
 const data=result?.adapter===adapter&&result.range===range?result.data:undefined;
 const days=useMemo(()=>data?activityDays(data):[],[data]);
 const {max,total}=useMemo(()=>{const values=days.flatMap(day=>day.cells.filter(cell=>!cell.future).map(cell=>activityValue(cell.counts,metric)));return {max:values.reduce((a,b)=>a>b?a:b,0n),total:values.reduce((a,b)=>a+b,0n)};},[days,metric]);
 const selected=days.flatMap(day=>day.cells).find(cell=>`${cell.date}/${cell.hour}`===focus);
 const query=async()=>{
  if(pending.current)return;pending.current=true;setBusy(true);setError('');const epoch=generation.current,selectedEpoch=rangeEpoch.current,selectedRange=range;
  try{const value=await adapter.call('dashboardActivity',activityWindow(range));if(generation.current===epoch&&rangeEpoch.current===selectedEpoch){setResult({adapter,range:selectedRange,data:value});setFocus(undefined);}}
  catch(e){if(generation.current===epoch&&rangeEpoch.current===selectedEpoch){setError(hostError(e).message);onError(e);}}
  finally{if(generation.current===epoch){pending.current=false;setBusy(false);}}
 };
 return <Card className="dashboard-activity-card" data-metric={metric} aria-label={t('dashboard:activityLabel')}><Card.Header><div className="dashboard-activity-heading"><Card.Title><CalendarDays size={17}/>{t('dashboard:activityTitle')}</Card.Title><Card.Description>{t('dashboard:activityHint')}</Card.Description></div><div className="dashboard-activity-header-actions"><Chip size="sm" variant="soft" color="default">{t('dashboard:onDemand')}</Chip><Popover><Button isIconOnly variant="ghost" aria-label={t('dashboard:activityHelp')}><Info size={15}/></Button><Popover.Content placement="bottom end" className="dashboard-activity-help"><Popover.Dialog><Popover.Heading>{t('dashboard:activityHelp')}</Popover.Heading><p>{t('dashboard:activityRanges')}</p><p>{t('dashboard:activityRetention')}</p><p>{t('dashboard:activityScale')}</p></Popover.Dialog></Popover.Content></Popover></div></Card.Header><Card.Content>
  <div className="dashboard-activity-toolbar"><Tabs className="dashboard-activity-range" selectedKey={range} onSelectionChange={key=>{rangeEpoch.current++;setRange(String(key) as ActivityRange);setError('');setFocus(undefined);}}><Tabs.ListContainer><Tabs.List aria-label={t('dashboard:rangeLabel')}>{activityRanges.map(([key,title],i)=><Tabs.Tab key={key} id={key}>{i>0&&<Tabs.Separator/>}<Tabs.Indicator/>{t(title)}</Tabs.Tab>)}</Tabs.List></Tabs.ListContainer></Tabs><div className="dashboard-activity-actions"><Select aria-label={t('dashboard:metricLabel')} value={metric} onValueChange={key=>setMetric(key as ActivityMetric)}>{activityMetrics.map(([key,label])=><SelectOption key={key} value={key}>{t(label)}</SelectOption>)}</Select><Button variant="secondary" isDisabled={busy} onPress={()=>void query()}><RefreshCw size={14}/>{busy?t('dashboard:querying'):data?t('dashboard:refreshActivity'):t('dashboard:queryActivity')}</Button></div></div>
  {error&&<InlineAlert status={data?'warning':'danger'} role="alert" title={data?t('dashboard:activityStale'):t('dashboard:activityFailed')}>{error}</InlineAlert>}
  {!data?<div className="dashboard-activity-empty"><CalendarDays size={25}/><span>{t('dashboard:activityEmpty')}</span><small>{t('dashboard:activityManual')}</small></div>:<>
   <div className="dashboard-activity-summary"><span>{t(activityMetrics.find(([key])=>key===metric)![1])} <strong>{count(String(total))}</strong></span><time dateTime={data.collectedAt}>{t('dashboard:queriedAt',{time:formatDateTime(data.collectedAt)})}</time></div>
   <ActivityGrid days={days} metric={metric} max={max} onInspect={setFocus}/>
   <div className="dashboard-activity-footer"><p className="dashboard-activity-selection" aria-live="polite">{selected?cellLabel(selected):t('dashboard:inspectHour')}</p><div className="dashboard-activity-legend"><span>{t('dashboard:low')}</span>{[0,1,2,3,4].map(level=><i key={level} data-level={level}/>)}<span>{t('dashboard:high')}</span><span className="dashboard-activity-no-data"><i data-empty="true"/>{t('dashboard:noMetrics')}</span></div></div>
  </>}
 </Card.Content></Card>;
});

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
 return `${cell.date} ${String(cell.hour).padStart(2,'0')}:00–${String(cell.hour+1).padStart(2,'0')}:00 · ${cell.future?'尚未到达':`发送 ${count(c.sentFrames)} 帧，接收 ${count(c.receivedFrames)} 帧，启动 ${count(c.starts)} 次，失败请求 ${count(c.failedOperations)}，请求超时 ${count(c.timedOutOperations)}${cell.hasMetrics?'':'；无保留指标'}`}`;
}
const ActivityGrid=memo(function ActivityGrid({days,metric,max,onInspect}:{days:ActivityDay[];metric:ActivityMetric;max:bigint;onInspect:(key:string|undefined)=>void}){
 return <div className="dashboard-activity-scroll"><div className="dashboard-activity-grid" role="group" aria-label="按日期和小时排列的活动热度"><div className="dashboard-activity-hours" aria-hidden="true"><span>日期 / 时</span>{Array.from({length:24},(_,hour)=><span key={hour}>{String(hour).padStart(2,'0')}</span>)}</div>{days.map(day=><div className="dashboard-activity-day" key={day.date}><time dateTime={day.date}>{day.date.slice(5)}</time>{day.cells.map(cell=><button key={cell.hour} type="button" className="dashboard-activity-cell" data-level={activityLevel(activityValue(cell.counts,metric),max)} data-empty={!cell.hasMetrics&&activityValue(cell.counts,metric)===0n?'true':undefined} disabled={cell.future} aria-label={cellLabel(cell)} title={cellLabel(cell)} onFocus={()=>onInspect(`${cell.date}/${cell.hour}`)} onBlur={()=>onInspect(undefined)} onMouseEnter={()=>onInspect(`${cell.date}/${cell.hour}`)} onMouseLeave={()=>onInspect(undefined)}/>)}</div>)}</div></div>;
});
export const DashboardActivity=memo(function DashboardActivity({adapter,onError}:{adapter:ProjectAdapter;onError:(e:unknown)=>void}){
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
 return <Card className="dashboard-activity-card" data-metric={metric} aria-label="运行活动热力图"><Card.Header><div className="dashboard-activity-heading"><Card.Title><CalendarDays size={17}/>运行活动</Card.Title><Card.Description>按本地小时查看保留数据的热度 · 手动查询</Card.Description></div><div className="dashboard-activity-header-actions"><Chip size="sm" variant="soft" color="default">按需统计</Chip><Popover><Button isIconOnly variant="ghost" aria-label="热度统计说明"><Info size={15}/></Button><Popover.Content placement="bottom end" className="dashboard-activity-help"><Popover.Dialog><Popover.Heading>热度统计说明</Popover.Heading><p>当天按今日，近一周含今日共 7 天，近一月含今日共 30 天。</p><p>只统计仍保留的运行与指标；清理、采样缺口及降采样可能影响热度，无保留记录不代表没有运行。</p><p>色阶相对于当前范围的最大值。失败与超时分别展示，不相加。</p></Popover.Dialog></Popover.Content></Popover></div></Card.Header><Card.Content>
  <div className="dashboard-activity-toolbar"><Tabs className="dashboard-activity-range" selectedKey={range} onSelectionChange={key=>{rangeEpoch.current++;setRange(String(key) as ActivityRange);setError('');setFocus(undefined);}}><Tabs.ListContainer><Tabs.List aria-label="热度时间范围">{activityRanges.map(([key,title],i)=><Tabs.Tab key={key} id={key}>{i>0&&<Tabs.Separator/>}<Tabs.Indicator/>{title}</Tabs.Tab>)}</Tabs.List></Tabs.ListContainer></Tabs><div className="dashboard-activity-actions"><Select aria-label="热度指标" value={metric} onValueChange={key=>setMetric(key as ActivityMetric)}>{activityMetrics.map(([key,label])=><SelectOption key={key} value={key}>{label}</SelectOption>)}</Select><Button variant="secondary" isDisabled={busy} onPress={()=>void query()}><RefreshCw size={14}/>{busy?'查询中…':data?'刷新热度':'查询热度'}</Button></div></div>
  {error&&<InlineAlert status={data?'warning':'danger'} role="alert" title={data?'查询失败，当前保留上次结果。':'活动热度查询失败'}>{error}</InlineAlert>}
  {!data?<div className="dashboard-activity-empty"><CalendarDays size={25}/><span>选择时间范围，点击「查询热度」</span><small>不自动扫描历史数据，也不随首页实时指标刷新</small></div>:<>
   <div className="dashboard-activity-summary"><span>{activityMetrics.find(([key])=>key===metric)?.[1]} <strong>{count(String(total))}</strong></span><time dateTime={data.collectedAt}>查询于 {formatDateTime(data.collectedAt)}</time></div>
   <ActivityGrid days={days} metric={metric} max={max} onInspect={setFocus}/>
   <div className="dashboard-activity-footer"><p className="dashboard-activity-selection" aria-live="polite">{selected?cellLabel(selected):'悬停或使用键盘查看某个小时的收发与请求数据'}</p><div className="dashboard-activity-legend"><span>少</span>{[0,1,2,3,4].map(level=><i key={level} data-level={level}/>)}<span>多</span><span className="dashboard-activity-no-data"><i data-empty="true"/>无保留指标</span></div></div>
  </>}
 </Card.Content></Card>;
});

import {formatNumber} from './localization.ts';
import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {InlineAlert} from './inline-alert';
import {memo,useEffect,useId,useLayoutEffect,useRef,useState} from 'react';
import type {ReactNode} from 'react';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {Table} from '@heroui/react/table';
import {ArrowDownLeft,ArrowRight,ArrowUpRight,Box,ChartNoAxesCombined,FolderKanban,LayoutDashboard,Plus,Radio,RefreshCw,Waypoints} from 'lucide-react';
import type {ProjectAdapter} from './project-contracts';
import {hostError,type SharedResourceKind} from './contracts';
import {Button} from './ui';
import {Empty} from './components';
import {formatDateTime} from './display-time';
import {appendDashboardSample,counter,dashboardBytes,dashboardCount as count,dashboardPercent as percent,dashboardSuccess,type DashboardSample,type DashboardSeries,type DashboardSnapshot} from './dashboard-model';
import {startDashboardPolling} from './dashboard-poll';
import {DashboardActivity} from './dashboard-activity';
import {DashboardResourceSummary} from './dashboard-resource-summary';
import './project-dashboard.css';

type Tone='accent'|'success'|'warning'|'danger'|'cyan'|'violet'|'stat-cyan'|'stat-violet'|'stat-indigo';
function Metric({label,value,unit,detail,badge,tone}:{label:string;value:string;unit?:string;detail:ReactNode;badge:ReactNode;tone?:Tone}){
 useWorkbenchTranslation();
 return <section className={`dashboard-metric${tone?` dashboard-tone-${tone}`:''}`} role="group" aria-label={label}>
  <span className="dashboard-metric-label">{label}</span>
  <div className="dashboard-metric-main"><div className="dashboard-metric-value"><strong className={value.length>13?'dashboard-number is-long':'dashboard-number'} title={value}>{value}</strong>{unit&&<span className="dashboard-unit">{unit}</span>}</div>{badge}</div>
  <div className="dashboard-metric-detail">{detail}</div>
 </section>;
}
const rateText=(n:number|null|undefined)=>n==null?t('dashboard:waitSample'):t('dashboard:rate',{value:formatNumber(n,{maximumFractionDigits:1})});
function TrafficChart({samples}:{samples:DashboardSample[]}){
 useWorkbenchTranslation();
 const id=useId().replace(/:/g,'');const [focus,setFocus]=useState<number>();
 const width=720,height=174,left=48,right=12,top=15,bottom=25,chartW=width-left-right,chartH=height-top-bottom;
 const max=Math.max(1,...samples.flatMap(s=>[s.sent??0,s.received??0]));
 const earliest=samples[0]?.at??0,latest=samples.at(-1)?.at??earliest;
 const x=(i:number)=>left+(samples.length>1?(samples[i].at-earliest)/Math.max(1,latest-earliest):1)*chartW;
 const y=(n:number)=>top+chartH-n/max*chartH;
 const segments=(key:'sent'|'received')=>{const lines:{x:number;y:number}[][]=[];let line:{x:number;y:number}[]=[];samples.forEach((s,i)=>{const n=s[key];if(n===null){if(line.length)lines.push(line);line=[];}else line.push({x:x(i),y:y(n)});});if(line.length)lines.push(line);return lines;};
 const lines=(['sent','received'] as const).flatMap((key,k)=>segments(key).map((points,i)=>({id:`${key}-${i}`,key,points,path:`M${points.map(p=>`${p.x},${p.y}`).join(' L')}`,color:k?'var(--dashboard-violet)':'var(--dashboard-cyan)'})));
 const chosen=focus===undefined?samples.at(-1):samples[focus]??samples.at(-1);
 const overlaps=chosen?.sent!=null&&chosen.sent===chosen.received;
 const hasRates=samples.some(s=>s.sent!==null||s.received!==null);
 return <div className="dashboard-traffic-chart">
  <div className="dashboard-chart-legend"><span className="dashboard-tone-cyan"><i/>{t('dashboard:sentLine')}<Chip size="sm" variant="soft" color={chosen?.sent==null?'default':'accent'} className="dashboard-metric-badge dashboard-chart-rate">{rateText(chosen?.sent)}</Chip></span><span className="dashboard-tone-violet"><i className="is-dashed"/>{t('dashboard:receivedLine')}<Chip size="sm" variant="soft" color={chosen?.received==null?'default':'accent'} className="dashboard-metric-badge dashboard-chart-rate">{rateText(chosen?.received)}</Chip></span>{overlaps&&<span className="dashboard-chart-overlap">{t('dashboard:overlap')}</span>}</div>
  <div className="dashboard-chart-surface"><svg viewBox={`0 0 ${width} ${height}`} role="group" aria-label={t('dashboard:chartLabel')}>
   <defs>{['sent','received'].map((key,i)=><linearGradient key={key} id={`${id}-${key}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={i?'var(--dashboard-violet)':'var(--dashboard-cyan)'} stopOpacity=".22"/><stop offset="100%" stopColor={i?'var(--dashboard-violet)':'var(--dashboard-cyan)'} stopOpacity="0"/></linearGradient>)}</defs>
   {[0,.5,1].map(n=><g key={n}><line x1={left} x2={width-right} y1={y(max*n)} y2={y(max*n)} className="dashboard-gridline"/><text x={left-8} y={y(max*n)+4} textAnchor="end">{formatNumber((max*n),{maximumFractionDigits:1})}</text></g>)}
   <g className="dashboard-chart-areas">{lines.filter(line=>line.points.length>1).map(line=><path key={line.id} d={`${line.path} L${line.points.at(-1)!.x},${top+chartH} L${line.points[0].x},${top+chartH} Z`} fill={`url(#${id}-${line.key})`}/>)}</g>
   <g className="dashboard-chart-lines">{lines.filter(line=>line.points.length>1).map(line=><path key={line.id} data-series={line.key} d={line.path} fill="none" stroke={line.color} strokeWidth="2" strokeDasharray={line.key==='received'?'6 4':undefined}/>)}</g>
   <g className="dashboard-chart-points">{lines.map(line=><g key={line.id} data-series={line.key} style={{color:line.color}}>{line.points.map((p,j)=><circle key={j} cx={p.x} cy={p.y} r={line.key==='sent'?3.5:1.75} fill={line.key==='sent'?'var(--surface)':'currentColor'} stroke="currentColor" strokeWidth={line.key==='sent'?1.5:0}/>)}</g>)}</g>
   {samples.map((s,i)=>(s.sent!==null||s.received!==null)&&<g key={`${s.at}-${i}`} role="button" tabIndex={0} aria-label={t('dashboard:sampleLabel',{time:formatDateTime(new Date(s.at)),sent:rateText(s.sent),received:rateText(s.received)})} onFocus={()=>setFocus(i)} onBlur={()=>setFocus(undefined)} onMouseEnter={()=>setFocus(i)} onMouseLeave={()=>setFocus(undefined)} onClick={()=>setFocus(i)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setFocus(i);}}}><rect x={x(i)-Math.min(10,chartW/Math.max(2,samples.length)/2)} y={top} width={Math.min(20,chartW/Math.max(2,samples.length))} height={chartH} fill="transparent"/>{focus===i&&<line x1={x(i)} x2={x(i)} y1={top} y2={top+chartH} className="dashboard-cursor"/>}</g>)}
   {samples.length>1&&<><text x={left} y={height-3}>{formatDateTime(new Date(earliest)).slice(11)}</text><text x={width-right} y={height-3} textAnchor="end">{formatDateTime(new Date(latest)).slice(11)}</text></>}
  </svg>{!hasRates&&<div className="dashboard-chart-empty"><ChartNoAxesCombined size={25}/><span>{t('dashboard:buildingChart')}</span><small>{t('dashboard:sampleWait')}</small></div>}</div>
  <div className="dashboard-chart-caption"><span>{chosen?formatDateTime(new Date(chosen.at)):t('dashboard:notSampled')} · {t('dashboard:localTime')}</span><span>{t('dashboard:sampleGap')}</span></div>
 </div>;
}
function Distribution({label,items,total}:{label:string;items:{name:string;count:number;tone:Tone}[];total:number}){
 useWorkbenchTranslation();
 return <div className="dashboard-distribution"><div className="dashboard-distribution-heading"><strong>{label}</strong><span>{t('dashboard:terminals',{count:count(total)})}</span></div><div className="dashboard-stacked" role="img" aria-label={`${label}：${items.map(i=>`${i.name} ${t('dashboard:terminals',{count:count(i.count)})}`).join('，')}`}>{items.map(item=><span key={item.name} className={`dashboard-tone-${item.tone}`} style={{width:`${percent(item.count,total)}%`}}/>)}</div><div className="dashboard-distribution-legend">{items.map(item=><span key={item.name} className={`dashboard-tone-${item.tone}`}><i/>{item.name}<strong>{count(item.count)}</strong></span>)}</div></div>;
}
function TerminalRing({live}:{live:DashboardSnapshot['live']}){
 useWorkbenchTranslation();
 const other=Math.max(0,live.terminals-live.online-live.reconnecting-live.failed);
 const items=[{name:t('dashboard:online'),count:live.online,tone:'success'},{name:t('dashboard:reconnecting'),count:live.reconnecting,tone:'warning'},{name:t('dashboard:connectionFailed'),count:live.failed,tone:'danger'},{name:t('dashboard:otherTerminals'),count:other,tone:'accent'}] as const;
 let offset=0;
 return <div className="dashboard-terminal-status"><div className="dashboard-ring"><svg viewBox="0 0 160 160" role="img" aria-label={items.map(i=>`${i.name} ${t('dashboard:terminals',{count:count(i.count)})}`).join('，')}><circle cx="80" cy="80" r="64" className="dashboard-ring-track"/>{items.map(item=>{const size=percent(item.count,live.terminals);const start=offset;offset+=size;return <circle key={item.name} cx="80" cy="80" r="64" pathLength="100" className={`dashboard-ring-segment dashboard-tone-${item.tone}`} strokeDasharray={`${size} ${100-size}`} strokeDashoffset={-start}/>;})}</svg><div><strong>{formatNumber(percent(live.online,live.terminals),{minimumFractionDigits:1,maximumFractionDigits:1})}<small>%</small></strong><span>{t('dashboard:onlineRate')}</span></div></div><div className="dashboard-ring-legend">{items.map(item=><div key={item.name}><span className={`dashboard-tone-${item.tone}`}><i/>{item.name}</span><strong>{count(item.count)}</strong></div>)}</div></div>;
}
const lifecycle:Record<string,string>={get accepted(){return t('dashboard:preparing');},get running(){return t('shell:states.running');},get stopping(){return t('shell:states.stopping');},get finished(){return t('shell:states.finished');}};
export const ProjectDashboard=memo(function ProjectDashboard({adapter,active=true,onError,onProject,onCreate,onLibrary}:{adapter:ProjectAdapter;active?:boolean;onError:(error:unknown)=>void;onProject:(id:string,name:string,monitor:boolean)=>void;onCreate:()=>void;onLibrary:(resourceId?:string,kind?:SharedResourceKind)=>void}){
 useWorkbenchTranslation();
 const [data,setData]=useState<DashboardSnapshot>();const [error,setError]=useState('');const [loading,setLoading]=useState(true);const [series,setSeries]=useState<DashboardSeries>({samples:[]});
 const pollRef=useRef<ReturnType<typeof startDashboardPolling<DashboardSnapshot>>|null>(null);const report=useRef(onError);report.current=onError;
 const visible=useRef(active);visible.current=active;
 const main=useRef<HTMLElement>(null),scrollTop=useRef(0);
 useLayoutEffect(()=>{scrollTop.current=0;if(main.current)main.current.scrollTop=0;},[adapter]);
 useLayoutEffect(()=>{if(active&&main.current)main.current.scrollTop=scrollTop.current;},[active]);
 useEffect(()=>{setData(undefined);setSeries({samples:[]});setError('');setLoading(true);const poll=startDashboardPolling({load:()=>adapter.call('dashboard',{}),visibility:document,active:visible.current,onValue:value=>{setData(value);setError('');setLoading(false);setSeries(previous=>appendDashboardSample(previous,value));},onError:e=>{setError(hostError(e).message);setLoading(false);report.current(e);},onGap:()=>setSeries(previous=>({samples:previous.samples}))});pollRef.current=poll;return()=>{poll.stop();pollRef.current=null;};},[adapter]);
 useEffect(()=>{pollRef.current?.setActive(active);},[active]);
 const complete=data&&data.live.runIds.length===data.projects.active;
 const live=data?.live,traffic=live?.traffic,last=series.samples.at(-1);
 const hasActiveRuns=Boolean(data?.projects.active);
 const hasFailures=(counter(traffic?.failedOperations)??0n)>0n;
 const hasRequests=hasFailures||(counter(traffic?.successfulOperations)??0n)>0n;
 return <main ref={main} className="project-dashboard" aria-label={t('shell:home')} onScroll={event=>{if(active)scrollTop.current=event.currentTarget.scrollTop;}}>
  <header className="dashboard-heading"><div><h1>{t('shell:home')}</h1><p>{t('dashboard:subtitle')}</p></div><div className="dashboard-heading-actions"><Chip size="sm" variant="soft" color={error?'warning':data?'success':'default'}><span className={`dashboard-live-dot ${error?'is-stale':''}`}/>{error?t('dashboard:updatePaused'):data?t('dashboard:updateInterval'):t('dashboard:loadingStats')}</Chip><Button variant="ghost" isIconOnly aria-label={t('dashboard:refresh')} onPress={()=>pollRef.current?.refresh()}><RefreshCw size={15}/></Button><Button className="primary" onPress={onCreate}><Plus size={15}/>{t('projects:newProject')}</Button></div></header>
  {error&&<InlineAlert status={data?'warning':'danger'} role="alert" title={data?t('dashboard:staleStats'):t('dashboard:unavailable')} actions={<Button tone="accent" onPress={()=>pollRef.current?.refresh()}>{t('dashboard:reload')}</Button>}>{error}</InlineAlert>}
  {!data?<Empty>{loading?t('dashboard:loadingSummary'):t('dashboard:waitHost')}</Empty>:<>
   <div className="dashboard-metrics">
    <Card className="dashboard-metric-group" role="group" aria-label={t('dashboard:projectsTerminals')}>
     <Metric label={t('dashboard:projectOverview')} tone="accent" value={count(data.projects.total)} unit={t('common:units.item')} badge={<Chip size="sm" variant="soft" color="default">{t('dashboard:allProjects')}</Chip>} detail={<span>{t('dashboard:configuredTerminals',{count:count(data.configuration.terminals)})}</span>}/>
     <Metric label={t('dashboard:activeRuns')} tone={data.projects.active?'success':'stat-indigo'} value={count(data.projects.active)} unit={t('common:units.item')} badge={<Chip size="sm" variant="soft" color={data.projects.active?'success':'default'}>{data.projects.active?t('shell:states.running'):t('dashboard:noRuns')}</Chip>} detail={<><span>{t('dashboard:continuousConfigs',{count:count(data.projects.continuous)})}</span><span>{t('dashboard:autoRunConfigs',{count:count(data.projects.autoRun)})}</span></>}/>
     <Metric label={t('dashboard:currentOnline')} tone={!complete?'warning':live?.terminals?live.online<live.terminals?'warning':'success':undefined} value={complete?count(live?.online):t('dashboard:synchronizing')} unit={complete?t('common:units.terminal'):undefined} badge={<Chip size="sm" variant="soft" color={!complete?'warning':live?.terminals?live.online===live.terminals?'success':'warning':'default'}>{!complete?t('dashboard:synchronizing'):live?.terminals?t('dashboard:percentOnline',{value:formatNumber(percent(live.online,live.terminals),{minimumFractionDigits:1,maximumFractionDigits:1})}):t('dashboard:noTerminals')}</Chip>} detail={<><span>{t('dashboard:activeTerminalCount',{count:count(live?.terminals)})}</span><span>{t('dashboard:reconnectingCount',{count:count(live?.reconnecting)})}</span></>}/>
    </Card>
    <Card className="dashboard-metric-group" role="group" aria-label={t('dashboard:protocolSummary')}>
     <Metric label={t('dashboard:activeSent')} tone="cyan" value={count(traffic?.sentFrames)} unit={t('common:units.frame')} badge={<Chip size="sm" variant="soft" color={hasActiveRuns?'accent':'default'} className="dashboard-metric-badge dashboard-tone-cyan"><ArrowUpRight size={13}/>{hasActiveRuns?rateText(last?.sent):t('dashboard:noRuns')}</Chip>} detail={<><span>{dashboardBytes(traffic?.sentBytes)}</span><span>{hasActiveRuns?t('dashboard:sinceStart'):t('dashboard:finalHistory')}</span></>}/>
     <Metric label={t('dashboard:activeReceived')} tone="violet" value={count(traffic?.receivedFrames)} unit={t('common:units.frame')} badge={<Chip size="sm" variant="soft" color={hasActiveRuns?'accent':'default'} className="dashboard-metric-badge dashboard-tone-violet"><ArrowDownLeft size={13}/>{hasActiveRuns?rateText(last?.received):t('dashboard:noRuns')}</Chip>} detail={<><span>{dashboardBytes(traffic?.receivedBytes)}</span><span>{hasActiveRuns?t('dashboard:sinceStart'):t('dashboard:finalHistory')}</span></>}/>
     <Metric label={t('dashboard:requestSuccess')} tone={hasFailures?'danger':hasRequests?'success':undefined} value={dashboardSuccess(traffic??{})} badge={<Chip size="sm" variant="soft" color={hasFailures?'danger':hasRequests?'success':'default'}>{hasFailures?t('dashboard:failedRequests'):hasRequests?t('dashboard:healthyRequests'):t('dashboard:noCompletedRequests')}</Chip>} detail={<><span>{t('dashboard:successCount',{count:count(traffic?.successfulOperations)})}</span><span>{t('dashboard:failureCount',{count:count(traffic?.failedOperations)})}</span></>}/>
    </Card>
   </div>
   <div className="dashboard-scope-note"><Radio size={12}/><span>{hasActiveRuns?t('dashboard:activeScope'):t('dashboard:inactiveScope')}{t('dashboard:successFormula')}{!complete&&t('dashboard:partialStats')}</span></div>
   <div className="dashboard-primary-grid">
    <Card className="dashboard-chart-card"><Card.Header><div className="dashboard-traffic-heading"><Card.Title><ChartNoAxesCombined size={17}/>{t('dashboard:traffic')}</Card.Title><Card.Description>{t('dashboard:liveHistory')}</Card.Description></div><Chip size="sm" variant="soft" color="accent">{t('dashboard:framesPerSecond')}</Chip></Card.Header><Card.Content><TrafficChart samples={series.samples}/></Card.Content><Card.Footer className="dashboard-traffic-footer"><span>{t('dashboard:timeouts')}<strong>{count(traffic?.timedOutOperations)}</strong></span><span>{t('dashboard:retries')}<strong>{count(traffic?.retries)}</strong></span><span>{t('dashboard:decodeErrors')}<strong>{count(traffic?.decodeErrors)}</strong></span><small>{t('dashboard:recordingHint')}</small></Card.Footer></Card>
    <Card><Card.Header><div><Card.Title><Radio size={17}/>{t('dashboard:terminalState')}</Card.Title><Card.Description>{complete?t('dashboard:actualState'):t('dashboard:syncState')}</Card.Description></div><Chip size="sm" variant="soft" color="default">{t('dashboard:terminals',{count:count(live?.terminals)})}</Chip></Card.Header><Card.Content>{live&&<TerminalRing live={live}/>}</Card.Content></Card>
   </div>
   <div className="dashboard-secondary-grid">
    <Card><Card.Header><div><Card.Title><Box size={17}/>{t('dashboard:configurationMap')}</Card.Title><Card.Description>{t('dashboard:allSavedConfigs')}</Card.Description></div><Chip size="sm" variant="soft" color="accent">{t('shell:saved')}</Chip></Card.Header><Card.Content className="dashboard-distributions"><Distribution label={t('dashboard:transport')} total={data.configuration.terminals} items={[{name:'TCP',count:data.configuration.tcp,tone:'cyan'},{name:'UDP',count:data.configuration.udp,tone:'violet'}]}/><Distribution label={t('dashboard:edition')} total={data.configuration.terminals} items={(['2011','2013','2019'] as const).map((edition,i)=>({name:edition,count:data.configuration.editions[edition]??0,tone:(['accent','stat-violet','stat-cyan'] as const)[i]}))}/></Card.Content></Card>
    <Card><Card.Header><div><Card.Title><ChartNoAxesCombined size={17}/>{t('dashboard:weekRuns')}</Card.Title><Card.Description>{t('dashboard:utcDays')}</Card.Description></div><Chip size="sm" variant="soft" color="default">UTC</Chip></Card.Header><Card.Content><div className="dashboard-daily-bars" role="list" aria-label={t('dashboard:weekStarts')}>{data.runStarts.map(day=><div key={day.date} role="listitem" tabIndex={0} aria-label={t('dashboard:dailyStarts',{date:day.date,count:count(day.starts)})} title={t('dashboard:dailyCount',{date:day.date,count:count(day.starts)})}><strong>{count(day.starts)}</strong><div className="dashboard-daily-track"><span style={{height:`${percent(day.starts,Math.max(1,...data.runStarts.map(d=>d.starts)))}%`}}/></div><time dateTime={day.date}>{day.date.slice(5)}</time></div>)}</div></Card.Content></Card>
   </div>
   <DashboardActivity adapter={adapter} onError={onError}/>
   <DashboardResourceSummary data={data} onLibrary={kind=>onLibrary(undefined,kind)}/>
   <Card className="dashboard-project-card"><Card.Header><div><Card.Title><FolderKanban size={17}/>{t('dashboard:projectList')}</Card.Title><Card.Description>{t('dashboard:projectListHint')}</Card.Description></div><Button variant="ghost" onPress={()=>onLibrary()}><Waypoints size={14}/>{t('shell:library')}<ArrowRight size={13}/></Button></Card.Header><Card.Content>{!data.recentProjects.length?<div className="dashboard-zero"><LayoutDashboard size={30}/><strong>{t('dashboard:firstProject')}</strong><p>{t('dashboard:firstProjectHint')}</p><Button className="primary" onPress={onCreate}><Plus size={14}/>{t('projects:newProject')}</Button></div>:<div className="dashboard-table-scroll"><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label={t('dashboard:projectTable')} selectionMode="none"><Table.Header><Table.Column isRowHeader>{t('shell:projects')}</Table.Column><Table.Column>{t('shell:runState')}</Table.Column><Table.Column>{t('dashboard:configRevision')}</Table.Column><Table.Column>{t('dashboard:modifiedLocal')}</Table.Column><Table.Column>{t('dashboard:actions')}</Table.Column></Table.Header><Table.Body>{data.recentProjects.map(project=><Table.Row key={project.id} id={project.id}><Table.Cell><strong>{project.name}</strong></Table.Cell><Table.Cell><Chip size="sm" variant="soft" color={project.activeRun?.lifecycle==='running'?'success':project.activeRun?'accent':'default'}>{project.activeRun?lifecycle[project.activeRun.lifecycle]??project.activeRun.lifecycle:t('shell:states.stopped')}</Chip></Table.Cell><Table.Cell><span className="mono">r{project.revision}</span>{project.activeRun&&project.activeRun.revision!==project.revision&&<span className="dashboard-table-muted"> · {t('projects:activeRevision',{revision:project.activeRun.revision})}</span>}</Table.Cell><Table.Cell><time dateTime={project.updatedAt}>{formatDateTime(project.updatedAt)}</time></Table.Cell><Table.Cell><Button variant="ghost" aria-label={t(project.activeRun?'dashboard:monitorAction':'dashboard:openAction',{name:project.name})} onPress={()=>onProject(project.id,project.name,Boolean(project.activeRun))}>{project.activeRun?t('dashboard:viewMonitor'):t('dashboard:openProject')}<ArrowRight size={13}/></Button></Table.Cell></Table.Row>)}</Table.Body></Table.Content></Table.ScrollContainer></Table></div>}</Card.Content></Card>
   <footer className="dashboard-updated"><time dateTime={data.collectedAt}>{t('dashboard:updatedAt',{time:formatDateTime(data.collectedAt)})}</time></footer>
  </>}
 </main>;
});

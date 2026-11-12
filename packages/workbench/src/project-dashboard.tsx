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

type Tone='accent'|'success'|'warning'|'danger'|'cyan'|'violet';
function Metric({label,value,unit,detail,badge,tone}:{label:string;value:string;unit?:string;detail:ReactNode;badge:ReactNode;tone?:Tone}){
 return <section className={`dashboard-metric${tone?` dashboard-tone-${tone}`:''}`} role="group" aria-label={label}>
  <span className="dashboard-metric-label">{label}</span>
  <div className="dashboard-metric-main"><div className="dashboard-metric-value"><strong className={value.length>13?'dashboard-number is-long':'dashboard-number'} title={value}>{value}</strong>{unit&&<span className="dashboard-unit">{unit}</span>}</div>{badge}</div>
  <div className="dashboard-metric-detail">{detail}</div>
 </section>;
}
const rateText=(n:number|null|undefined)=>n==null?'等待采样':`${n.toLocaleString('zh-CN',{maximumFractionDigits:1})} 帧/s`;
function TrafficChart({samples}:{samples:DashboardSample[]}){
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
  <div className="dashboard-chart-legend"><span className="dashboard-tone-cyan"><i/>发送（实线）<Chip size="sm" variant="soft" color={chosen?.sent==null?'default':'accent'} className="dashboard-metric-badge dashboard-chart-rate">{rateText(chosen?.sent)}</Chip></span><span className="dashboard-tone-violet"><i className="is-dashed"/>接收（虚线）<Chip size="sm" variant="soft" color={chosen?.received==null?'default':'accent'} className="dashboard-metric-badge dashboard-chart-rate">{rateText(chosen?.received)}</Chip></span>{overlaps&&<span className="dashboard-chart-overlap">当前采样收发相同，曲线重合</span>}</div>
  <div className="dashboard-chart-surface"><svg viewBox={`0 0 ${width} ${height}`} role="group" aria-label="活动运行收发速率趋势，每 5 秒采样，最多保留 60 个点；空档表示尚无可比较样本。">
   <defs>{['sent','received'].map((key,i)=><linearGradient key={key} id={`${id}-${key}`} x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor={i?'var(--dashboard-violet)':'var(--dashboard-cyan)'} stopOpacity=".22"/><stop offset="100%" stopColor={i?'var(--dashboard-violet)':'var(--dashboard-cyan)'} stopOpacity="0"/></linearGradient>)}</defs>
   {[0,.5,1].map(n=><g key={n}><line x1={left} x2={width-right} y1={y(max*n)} y2={y(max*n)} className="dashboard-gridline"/><text x={left-8} y={y(max*n)+4} textAnchor="end">{(max*n).toLocaleString('zh-CN',{maximumFractionDigits:1})}</text></g>)}
   <g className="dashboard-chart-areas">{lines.filter(line=>line.points.length>1).map(line=><path key={line.id} d={`${line.path} L${line.points.at(-1)!.x},${top+chartH} L${line.points[0].x},${top+chartH} Z`} fill={`url(#${id}-${line.key})`}/>)}</g>
   <g className="dashboard-chart-lines">{lines.filter(line=>line.points.length>1).map(line=><path key={line.id} data-series={line.key} d={line.path} fill="none" stroke={line.color} strokeWidth="2" strokeDasharray={line.key==='received'?'6 4':undefined}/>)}</g>
   <g className="dashboard-chart-points">{lines.map(line=><g key={line.id} data-series={line.key} style={{color:line.color}}>{line.points.map((p,j)=><circle key={j} cx={p.x} cy={p.y} r={line.key==='sent'?3.5:1.75} fill={line.key==='sent'?'var(--surface)':'currentColor'} stroke="currentColor" strokeWidth={line.key==='sent'?1.5:0}/>)}</g>)}</g>
   {samples.map((s,i)=>(s.sent!==null||s.received!==null)&&<g key={`${s.at}-${i}`} role="button" tabIndex={0} aria-label={`${formatDateTime(new Date(s.at))}，发送 ${rateText(s.sent)}，接收 ${rateText(s.received)}`} onFocus={()=>setFocus(i)} onBlur={()=>setFocus(undefined)} onMouseEnter={()=>setFocus(i)} onMouseLeave={()=>setFocus(undefined)} onClick={()=>setFocus(i)} onKeyDown={e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setFocus(i);}}}><rect x={x(i)-Math.min(10,chartW/Math.max(2,samples.length)/2)} y={top} width={Math.min(20,chartW/Math.max(2,samples.length))} height={chartH} fill="transparent"/>{focus===i&&<line x1={x(i)} x2={x(i)} y1={top} y2={top+chartH} className="dashboard-cursor"/>}</g>)}
   {samples.length>1&&<><text x={left} y={height-3}>{formatDateTime(new Date(earliest)).slice(11)}</text><text x={width-right} y={height-3} textAnchor="end">{formatDateTime(new Date(latest)).slice(11)}</text></>}
  </svg>{!hasRates&&<div className="dashboard-chart-empty"><ChartNoAxesCombined size={25}/><span>正在建立实时曲线</span><small>连续两次采样后展示速率，约需 5 秒</small></div>}</div>
  <div className="dashboard-chart-caption"><span>{chosen?formatDateTime(new Date(chosen.at)):'尚未采样'} · 本地时间</span><span>运行变化或采样中断时留空</span></div>
 </div>;
}
function Distribution({label,items,total}:{label:string;items:{name:string;count:number;tone:Tone}[];total:number}){
 return <div className="dashboard-distribution"><div className="dashboard-distribution-heading"><strong>{label}</strong><span>{count(total)} 台</span></div><div className="dashboard-stacked" role="img" aria-label={`${label}：${items.map(i=>`${i.name} ${count(i.count)} 台`).join('，')}`}>{items.map(item=><span key={item.name} className={`dashboard-tone-${item.tone}`} style={{width:`${percent(item.count,total)}%`}}/>)}</div><div className="dashboard-distribution-legend">{items.map(item=><span key={item.name} className={`dashboard-tone-${item.tone}`}><i/>{item.name}<strong>{count(item.count)}</strong></span>)}</div></div>;
}
function TerminalRing({live}:{live:DashboardSnapshot['live']}){
 const other=Math.max(0,live.terminals-live.online-live.reconnecting-live.failed);
 const items=[{name:'在线',count:live.online,tone:'success'},{name:'等待重连',count:live.reconnecting,tone:'warning'},{name:'连接失败',count:live.failed,tone:'danger'},{name:'其他 / 待启动',count:other,tone:'accent'}] as const;
 let offset=0;
 return <div className="dashboard-terminal-status"><div className="dashboard-ring"><svg viewBox="0 0 160 160" role="img" aria-label={items.map(i=>`${i.name} ${count(i.count)} 台`).join('，')}><circle cx="80" cy="80" r="64" className="dashboard-ring-track"/>{items.map(item=>{const size=percent(item.count,live.terminals);const start=offset;offset+=size;return <circle key={item.name} cx="80" cy="80" r="64" pathLength="100" className={`dashboard-ring-segment dashboard-tone-${item.tone}`} strokeDasharray={`${size} ${100-size}`} strokeDashoffset={-start}/>;})}</svg><div><strong>{percent(live.online,live.terminals).toFixed(1)}<small>%</small></strong><span>终端在线率</span></div></div><div className="dashboard-ring-legend">{items.map(item=><div key={item.name}><span className={`dashboard-tone-${item.tone}`}><i/>{item.name}</span><strong>{count(item.count)}</strong></div>)}</div></div>;
}
const lifecycle:Record<string,string>={accepted:'准备启动',running:'运行中',stopping:'停止中',finished:'已结束'};
export const ProjectDashboard=memo(function ProjectDashboard({adapter,active=true,onError,onProject,onCreate,onLibrary}:{adapter:ProjectAdapter;active?:boolean;onError:(error:unknown)=>void;onProject:(id:string,name:string,monitor:boolean)=>void;onCreate:()=>void;onLibrary:(resourceId?:string,kind?:SharedResourceKind)=>void}){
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
 return <main ref={main} className="project-dashboard" aria-label="首页仪表盘" onScroll={event=>{if(active)scrollTop.current=event.currentTarget.scrollTop;}}>
  <header className="dashboard-heading"><div><h1>首页仪表盘</h1><p>当前账号的项目、终端与协议交互</p></div><div className="dashboard-heading-actions"><Chip size="sm" variant="soft" color={error?'warning':data?'success':'default'}><span className={`dashboard-live-dot ${error?'is-stale':''}`}/>{error?'数据更新暂停':data?'每 5 秒更新':'读取统计中'}</Chip><Button variant="ghost" isIconOnly aria-label="刷新仪表盘" onPress={()=>pollRef.current?.refresh()}><RefreshCw size={15}/></Button><Button className="primary" onPress={onCreate}><Plus size={15}/>新建项目</Button></div></header>
  {error&&<InlineAlert status={data?'warning':'danger'} role="alert" title={data?'统计更新失败，当前显示上次成功读取的数据。':'统计暂时无法读取。'} actions={<Button tone="accent" onPress={()=>pollRef.current?.refresh()}>重新读取</Button>}>{error}</InlineAlert>}
  {!data?<Empty>{loading?'正在汇总当前账号的项目与运行指标…':'等待执行端恢复后重新读取统计。'}</Empty>:<>
   <div className="dashboard-metrics">
    <Card className="dashboard-metric-group" role="group" aria-label="项目与终端概况">
     <Metric label="项目总览" tone="accent" value={count(data.projects.total)} unit="个" badge={<Chip size="sm" variant="soft" color="default">全部项目</Chip>} detail={<span>{count(data.configuration.terminals)} 台已配置终端</span>}/>
     <Metric label="活动运行" tone="success" value={count(data.projects.active)} unit="个" badge={<Chip size="sm" variant="soft" color={data.projects.active?'success':'default'}>{data.projects.active?'运行中':'暂无运行'}</Chip>} detail={<><span>{count(data.projects.continuous)} 个持续运行配置</span><span>{count(data.projects.autoRun)} 个启用自动运行</span></>}/>
     <Metric label="当前在线终端" tone={!complete||live?.terminals&&live.online<live.terminals?'warning':'success'} value={complete?count(live?.online):'同步中'} unit={complete?'台':undefined} badge={<Chip size="sm" variant="soft" color={!complete?'warning':live?.terminals?live.online===live.terminals?'success':'warning':'default'}>{!complete?'同步中':live?.terminals?`${percent(live.online,live.terminals).toFixed(1)}% 在线`:'暂无终端'}</Chip>} detail={<><span>活动运行规模 {count(live?.terminals)} 台</span><span>{count(live?.reconnecting)} 等待重连</span></>}/>
    </Card>
    <Card className="dashboard-metric-group" role="group" aria-label="协议交互概况">
     <Metric label="活动运行发送帧" tone="cyan" value={count(traffic?.sentFrames)} unit="帧" badge={<Chip size="sm" variant="soft" color={hasActiveRuns?'accent':'default'} className="dashboard-metric-badge dashboard-tone-cyan"><ArrowUpRight size={13}/>{hasActiveRuns?rateText(last?.sent):'暂无运行'}</Chip>} detail={<><span>{dashboardBytes(traffic?.sentBytes)}</span><span>{hasActiveRuns?'自各次启动累计':'最终数据见运行历史'}</span></>}/>
     <Metric label="活动运行接收帧" tone="violet" value={count(traffic?.receivedFrames)} unit="帧" badge={<Chip size="sm" variant="soft" color={hasActiveRuns?'accent':'default'} className="dashboard-metric-badge dashboard-tone-violet"><ArrowDownLeft size={13}/>{hasActiveRuns?rateText(last?.received):'暂无运行'}</Chip>} detail={<><span>{dashboardBytes(traffic?.receivedBytes)}</span><span>{hasActiveRuns?'自各次启动累计':'最终数据见运行历史'}</span></>}/>
     <Metric label="请求成功率" tone={hasFailures?'danger':hasRequests?'success':undefined} value={dashboardSuccess(traffic??{})} badge={<Chip size="sm" variant="soft" color={hasFailures?'danger':hasRequests?'success':'default'}>{hasFailures?'有失败请求':hasRequests?'交互正常':'暂无已完成请求'}</Chip>} detail={<><span>成功 {count(traffic?.successfulOperations)}</span><span>失败 {count(traffic?.failedOperations)}</span></>}/>
    </Card>
   </div>
   <div className="dashboard-scope-note"><Radio size={12}/><span>{hasActiveRuns?'仅汇总当前活动运行自各次启动以来的收发与请求，运行结束后移出；最终数据保留在对应项目的「运行历史」中。':'当前没有活动运行，收发计数为 0；已结束运行的最终数据请到对应项目的「运行历史」查看。'}成功率 = 成功 /（成功 + 失败），无已完成请求时显示 —。{!complete&&'部分运行正在启动或收尾，实时指标尚未齐全。'}</span></div>
   <div className="dashboard-primary-grid">
    <Card className="dashboard-chart-card"><Card.Header><div className="dashboard-traffic-heading"><Card.Title><ChartNoAxesCombined size={17}/>协议流量</Card.Title><Card.Description>实时收发速率 · 当前首页会话最近 60 个采样点</Card.Description></div><Chip size="sm" variant="soft" color="accent">帧 / 秒</Chip></Card.Header><Card.Content><TrafficChart samples={series.samples}/></Card.Content><Card.Footer className="dashboard-traffic-footer"><span>超时 <strong>{count(traffic?.timedOutOperations)}</strong></span><span>重试 <strong>{count(traffic?.retries)}</strong></span><span>解码异常 <strong>{count(traffic?.decodeErrors)}</strong></span><small>记录采集告警不计作协议失败</small></Card.Footer></Card>
    <Card><Card.Header><div><Card.Title><Radio size={17}/>终端状态</Card.Title><Card.Description>{complete?'当前活动运行中的实际状态':'正在同步活动运行状态'}</Card.Description></div><Chip size="sm" variant="soft" color="success">{count(live?.terminals)} 台</Chip></Card.Header><Card.Content>{live&&<TerminalRing live={live}/>}</Card.Content></Card>
   </div>
   <div className="dashboard-secondary-grid">
    <Card><Card.Header><div><Card.Title><Box size={17}/>终端配置版图</Card.Title><Card.Description>全部项目最新保存的配置，包含已停止项目</Card.Description></div><Chip size="sm" variant="soft" color="accent">已保存</Chip></Card.Header><Card.Content className="dashboard-distributions"><Distribution label="传输方式" total={data.configuration.terminals} items={[{name:'TCP',count:data.configuration.tcp,tone:'cyan'},{name:'UDP',count:data.configuration.udp,tone:'violet'}]}/><Distribution label="协议版本" total={data.configuration.terminals} items={(['2011','2013','2019'] as const).map((edition,i)=>({name:edition,count:data.configuration.editions[edition]??0,tone:(['accent','warning','success'] as const)[i]}))}/></Card.Content></Card>
    <Card><Card.Header><div><Card.Title><ChartNoAxesCombined size={17}/>近 7 日运行段</Card.Title><Card.Description>按 UTC 创建日期统计保留记录，含恢复与导入</Card.Description></div><Chip size="sm" variant="soft" color="default">UTC</Chip></Card.Header><Card.Content><div className="dashboard-daily-bars" role="list" aria-label="近七日运行段启动次数">{data.runStarts.map(day=><div key={day.date} role="listitem" tabIndex={0} aria-label={`${day.date}，${count(day.starts)} 次启动`} title={`${day.date} · ${count(day.starts)} 次`}><strong>{count(day.starts)}</strong><div className="dashboard-daily-track"><span style={{height:`${percent(day.starts,Math.max(1,...data.runStarts.map(d=>d.starts)))}%`}}/></div><time dateTime={day.date}>{day.date.slice(5)}</time></div>)}</div></Card.Content></Card>
   </div>
   <DashboardActivity adapter={adapter} onError={onError}/>
   <DashboardResourceSummary data={data} onLibrary={kind=>onLibrary(undefined,kind)}/>
   <Card className="dashboard-project-card"><Card.Header><div><Card.Title><FolderKanban size={17}/>项目速览</Card.Title><Card.Description>活动项目优先 · 最多展示 8 个，全部项目在左侧管理</Card.Description></div><Button variant="ghost" onPress={()=>onLibrary()}><Waypoints size={14}/>公共资源<ArrowRight size={13}/></Button></Card.Header><Card.Content>{!data.recentProjects.length?<div className="dashboard-zero"><LayoutDashboard size={30}/><strong>从第一个模拟项目开始</strong><p>创建终端分组、选择场景，然后启动 TCP / UDP 混合模拟。</p><Button className="primary" onPress={onCreate}><Plus size={14}/>新建项目</Button></div>:<div className="dashboard-table-scroll"><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label="仪表盘项目速览" selectionMode="none"><Table.Header><Table.Column isRowHeader>项目</Table.Column><Table.Column>运行状态</Table.Column><Table.Column>配置修订</Table.Column><Table.Column>最近修改 · 本地时间</Table.Column><Table.Column>操作</Table.Column></Table.Header><Table.Body>{data.recentProjects.map(project=><Table.Row key={project.id} id={project.id}><Table.Cell><strong>{project.name}</strong></Table.Cell><Table.Cell><Chip size="sm" variant="soft" color={project.activeRun?.lifecycle==='running'?'success':project.activeRun?'accent':'default'}>{project.activeRun?lifecycle[project.activeRun.lifecycle]??project.activeRun.lifecycle:'已停止'}</Chip></Table.Cell><Table.Cell><span className="mono">r{project.revision}</span>{project.activeRun&&project.activeRun.revision!==project.revision&&<span className="dashboard-table-muted"> · 活动 r{project.activeRun.revision}</span>}</Table.Cell><Table.Cell><time dateTime={project.updatedAt}>{formatDateTime(project.updatedAt)}</time></Table.Cell><Table.Cell><Button variant="ghost" aria-label={`${project.activeRun?'监控':'打开'}项目 ${project.name}`} onPress={()=>onProject(project.id,project.name,Boolean(project.activeRun))}>{project.activeRun?'查看监控':'打开项目'}<ArrowRight size={13}/></Button></Table.Cell></Table.Row>)}</Table.Body></Table.Content></Table.ScrollContainer></Table></div>}</Card.Content></Card>
   <footer className="dashboard-updated"><time dateTime={data.collectedAt}>更新于 {formatDateTime(data.collectedAt)}</time></footer>
  </>}
 </main>;
});

import {useLayoutEffect,useRef,useState,type KeyboardEvent} from 'react';
import {Binary,ChevronDown,ChevronUp,PencilLine} from 'lucide-react';
import {Button} from './ui';
import {useViewState} from './view-state';
import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {visibleGroups,type BitWord,type BitFilter,type BitGroup} from './bit-inspector-model';
import './bit-inspector.css';

export function bitName(group:BitGroup){
 return t((['bodyLength','versionFlag','encryption','reserved'].includes(group.key)?'codec:tree.':'codec:bits.')+group.key);
}
export function meaning(word:BitWord,group:BitGroup){
 const {key,value}=group;
 switch(key){
  case 'bodyLength':return value+' B · '+t('codec:bits.actual',{size:word.actual??'—'});
  case 'packetFlag':return t(value?'codec:bits.multipart':'codec:bits.single');
  case 'versionFlag':return value?'2019':t('codec:bits.legacy');
  case 'encryption':return value===1?'RSA':value?t('codec:bits.other')+' ('+value+')':t('codec:bits.plain');
  case 'latitude':return t(value?'codec:bits.south':'codec:bits.north');
  case 'longitude':return t(value?'codec:bits.west':'codec:bits.east');
  case 'load':return t(['codec:bits.empty','codec:bits.half','codec:tree.reserved','codec:bits.full'][value]);
  case 'acc':return value?'ON':'OFF';
  case 'fix':return t(value?'codec:bits.fixed':'codec:bits.noFix');
  case 'service':return t(value?'codec:bits.idle':'codec:bits.operating');
  case 'coordinates':return t(value?'codec:bits.encrypted':'codec:bits.plain');
  case 'fuel':case 'power':return t(value?'codec:bits.cut':'codec:bits.normal');
  case 'lock':return t(value?'codec:bits.locked':'codec:bits.unlocked');
  case 'front':case 'middle':case 'rear':case 'driver':case 'otherDoor':
   return t(value?'codec:bits.open':'codec:bits.closed');
  case 'motion':return t(value?'codec:bits.moving':'codec:bits.stopped');
  case 'gps':case 'beidou':case 'glonass':case 'galileo':return t(value?'codec:bits.used':'codec:bits.unused');
  default:return t(value?'codec:bits.on':'codec:bits.off');
 }
}
const position=({high,low}:BitGroup)=>high===low?String(low):high+'–'+low;
function navigate(e:KeyboardEvent<HTMLDivElement>){
 const cells=Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled'));
 const index=cells.indexOf(e.target as HTMLButtonElement);
 const next=({ArrowLeft:index-1,ArrowRight:index+1,Home:0,End:cells.length-1} as Record<string,number>)[e.key];
 if(next===undefined)return;
 e.preventDefault();e.stopPropagation();
 cells[next]?.focus();
}

export function BitInspector({word,selected,onPick,edit}:{word:BitWord;selected?:BitGroup;onPick:(group:BitGroup)=>void;edit?:()=>void}){
 const {t}=useWorkbenchTranslation();
 const [collapsed,setCollapsed]=useViewState('bits-collapsed',false);
 const [filter,setFilter]=useViewState<BitFilter>('bits-filter','all');
 const [hover,setHover]=useState<number>();
 const [focus,setFocus]=useState<number>();
 const legend=useRef<HTMLDivElement>(null);
 // Scroll only the legend. scrollIntoView would also move the surrounding panes.
 useLayoutEffect(()=>{
  const root=legend.current;
  if(!root)return;
  const current=root.querySelector<HTMLElement>('[aria-pressed=true]');
  if(!current){root.scrollTop=0;return;}
  const top=current.offsetTop,bottom=top+current.offsetHeight;
  if(top<root.scrollTop)root.scrollTop=top;
  else if(bottom>root.scrollTop+root.clientHeight)root.scrollTop=bottom-root.clientHeight;
 },[selected,filter,collapsed]);
 const header=word.kind==='properties';
 const visible=visibleGroups(word.groups,header?'all':filter);
 const labels=header?visible:visible.slice().sort((a,b)=>Number(!!b.value)-Number(!!a.value)||a.low-b.low);
 const preferred=selected&&visible.includes(selected)?selected:header?visible.at(-1):labels[0];
 const detail=visible.find(g=>g.low===(hover??focus))??preferred;
 const title=t('codec:tree.'+word.kind);
 function events(group:BitGroup){
  const enabled=visible.includes(group);
  const description=['Bit '+position(group),bitName(group),meaning(word,group),t('codec:bits.mask')+' '+group.mask,'BIN '+group.binary,'DEC '+group.value,'0–'+group.max].join(' · ');
  return {
   'data-tone':group.tone,'data-active':detail===group,'aria-pressed':selected===group,
   'aria-label':description,disabled:!enabled,tabIndex:preferred===group?0:-1,
   onMouseEnter:()=>setHover(group.low),onMouseLeave:()=>setHover(undefined),
   onFocus:()=>{setHover(undefined);setFocus(group.low);},onBlur:()=>setFocus(undefined),onClick:()=>onPick(group),
  };
 }
 return <section className="bit-inspector" aria-label={t('codec:bits.title')} data-kind={word.kind}>
  <header>
   <Binary size={15}/><strong title={word.field.path}>{title}</strong><code>0x{word.field.rawHex}</code>
   <span>{word.version??'2011 / 2013'}</span>
   <code className="bit-path">{word.field.path}</code>
   {!header&&!collapsed&&<div className="bit-filters" role="group" aria-label={t('codec:bits.filter')}>
    {(['all','set','known'] as const).map(mode=><Button key={mode} variant={filter===mode?'secondary':'ghost'}
     aria-pressed={filter===mode} onPress={()=>setFilter(mode)}>{t('codec:bits.'+mode)}</Button>)}
   </div>}
   {edit&&<Button variant="secondary" className="bit-edit-start" tone="accent" onPress={edit}><PencilLine size={13}/>{t('codec:compose.edit')}</Button>}
   <Button variant="ghost" isIconOnly aria-expanded={!collapsed} aria-label={t(collapsed?'codec:bits.expand':'codec:bits.collapse')}
    onPress={()=>setCollapsed(!collapsed)}>{collapsed?<ChevronUp size={15}/>:<ChevronDown size={15}/>}</Button>
  </header>
  {!collapsed&&<>
   <div className="bit-strip" role="group" aria-label={title} onKeyDown={navigate}>
    {word.groups.map(group=><button type="button" key={group.low} {...events(group)} data-bit={group.low}
     style={{gridColumn:'span '+group.binary.length}}>
     {[...group.binary].map((bit,i)=><span key={i} data-on={bit==='1'}><small>{group.high-i}</small><b>{bit}</b></span>)}
    </button>)}
   </div>
   <div ref={legend} className="bit-labels" onKeyDown={navigate}>
    {labels.map(group=><button type="button" key={group.low} {...events(group)} data-label={group.low}>
     <code>{position(group)}</code>{bitName(group)}
     {group.value!==0&&group.tone!=='muted'&&word.kind==='status'&&<b>{meaning(word,group)}</b>}
    </button>)}
   </div>
   {detail?<div className="bit-detail" data-tone={detail.tone}>
    <span><code>Bit {position(detail)}</code><strong>{bitName(detail)}</strong>{meaning(word,detail)}</span>
    <span><code>{t('codec:bits.mask')} {detail.mask}</code><code>BIN {detail.binary}</code><code>DEC {detail.value}</code><code>0–{detail.max}</code></span>
   </div>:<div className="bit-detail">{t('codec:bits.noSet')}</div>}
  </>}
 </section>;
}

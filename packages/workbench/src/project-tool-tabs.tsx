import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {ViewStateScope,ViewScrollBoundary} from './view-state';
import {useEffect,useRef,useId} from 'react';
import type {ReactNode} from 'react';
import {Tabs} from '@heroui/react/tabs';

/** One active HeroUI tool panel, with the separator variant used across pages. */
export function ProjectToolTabs<T extends string>({stateId,label,tabs,active,onSelect,children,context,headingStart,invalid=[],className='',panelClassName='',regionLabel=label}:{stateId?:string;label:string;regionLabel?:string;tabs:readonly (readonly [T,string])[];active:T;onSelect:(tab:T)=>void;children:ReactNode;context?:ReactNode;headingStart?:ReactNode;invalid?:readonly T[];className?:string;panelClassName?:string}){
 useWorkbenchTranslation();
 const generated=useId(),identity=stateId??generated;
 const list=useRef<HTMLDivElement>(null);
 useEffect(()=>{const container=list.current?.parentElement;const tab=list.current?.querySelector('[aria-selected="true"]');if(!container||!tab)return;const viewport=container.getBoundingClientRect(),selected=tab.getBoundingClientRect();if(selected.left<viewport.left)container.scrollLeft-=viewport.left-selected.left;else if(selected.right>viewport.right)container.scrollLeft+=selected.right-viewport.right;},[active]);
 return <section className={`project-tool-surface ${className}`} aria-label={regionLabel}><Tabs selectedKey={active} onSelectionChange={key=>onSelect(String(key) as T)} className="project-hero-tools">
  <div className="project-tool-heading">{headingStart}<Tabs.ListContainer className="project-tool-tabs-container"><Tabs.List ref={list} className="project-tool-tabs" aria-label={label}>{tabs.map(([tab,title],index)=><Tabs.Tab key={tab} id={tab} aria-label={title} data-invalid={invalid.includes(tab)?'true':undefined}>{index>0&&<Tabs.Separator/>}<Tabs.Indicator/>{title}{invalid.includes(tab)&&<span className="tool-tab-warning" role="img" aria-label={t('shell:incomplete')}>●</span>}</Tabs.Tab>)}</Tabs.List></Tabs.ListContainer>{context}</div>
  {tabs.map(([tab])=><Tabs.Panel key={tab} id={tab} className={`project-tool-panel ${panelClassName}`}>{active===tab&&<ViewStateScope name={`tool:${identity}:${tab}`}><ViewScrollBoundary>{children}</ViewScrollBoundary></ViewStateScope>}</Tabs.Panel>)}
 </Tabs></section>;
}

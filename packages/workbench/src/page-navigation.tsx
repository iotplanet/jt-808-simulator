import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {Pagination} from '@heroui/react/pagination';
import type {ReactNode} from 'react';
import {pageItems} from './pagination-state';
import './page-navigation.css';

interface PageNavigationProps {
 label:string;
 /** The application stores zero-based pages; displayed page numbers start at 1. */
 page:number;
 pageCount?:number;
 /** For cursor / offset APIs that do not provide a total. */
 hasNext?:boolean;
 onPageChange:(page:number)=>void;
 summary?:ReactNode;
 compact?:boolean;
 isDisabled?:boolean;
 previousLabel?:string;
 nextLabel?:string;
}

/** HeroUI owns the component appearance, sizing, focus and disabled states. */
export function PageNavigation({label,page,pageCount,hasNext=false,onPageChange,summary,compact=false,isDisabled=false,previousLabel=t('common:previousPage'),nextLabel=t('common:nextPage')}:PageNavigationProps){
 useWorkbenchTranslation();
 const count=pageCount===undefined?undefined:Math.max(1,pageCount);
 const items=count===undefined?[page]:pageItems(page,count,compact);
 const change=(next:number)=>{if(!isDisabled&&next!==page&&next>=0&&(count===undefined||next<count))onPageChange(next);};
 return <Pagination aria-label={label} size="sm" className={`workbench-pagination ${compact?'workbench-pagination-compact':''}`}>
  {summary!==undefined&&<Pagination.Summary>{summary}</Pagination.Summary>}
  <Pagination.Content>
   <Pagination.Item title={previousLabel}><Pagination.Previous aria-label={previousLabel} isDisabled={isDisabled||page===0} onPress={()=>change(page-1)}><Pagination.PreviousIcon/>{!compact&&previousLabel}</Pagination.Previous></Pagination.Item>
   {items.map((item,index)=><Pagination.Item key={item==='gap'?`gap-${index}`:item} title={item==='gap'?undefined:count===undefined?t('common:pageNumber',{page:item+1}):t('common:pageOf',{page:item+1,total:count})}>{item==='gap'?<Pagination.Ellipsis/>:<Pagination.Link aria-label={t('common:pageNumber',{page:item+1})} isActive={item===page} isDisabled={isDisabled} onPress={()=>change(item)}>{item+1}</Pagination.Link>}</Pagination.Item>)}
   <Pagination.Item title={nextLabel}><Pagination.Next aria-label={nextLabel} isDisabled={isDisabled||(count===undefined?!hasNext:page+1>=count)} onPress={()=>change(page+1)}>{!compact&&nextLabel}<Pagination.NextIcon/></Pagination.Next></Pagination.Item>
  </Pagination.Content>
 </Pagination>;
}

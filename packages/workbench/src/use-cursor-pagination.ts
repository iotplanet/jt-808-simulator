import {useViewState} from './view-state';
import {moveCursor} from './pagination-state';

/** Mounted per run/query by the monitor tool's existing keys. */
export function useCursorPagination<C>(key="cursor"){
 const [trail,setTrail]=useViewState<(C|null)[]>(key,[]);
 return {
  before:trail.at(-1)??null,
  page:trail.length,
  change:(page:number,next:C|null|undefined)=>setTrail(previous=>moveCursor(previous,page,next)),
  reset:()=>setTrail([]),
 };
}

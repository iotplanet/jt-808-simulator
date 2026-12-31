export type RightTool='inspector'|'help';
export type BottomTool='runs'|'notifications';
export interface WorkbenchLayout {projects:boolean;leftTool?:'lab';right:RightTool|null;bottom:BottomTool|null;leftWidth:number;rightWidth:number;bottomHeight:number}
export const defaultWorkbenchLayout:WorkbenchLayout={projects:true,right:null,bottom:null,leftWidth:252,rightWidth:292,bottomHeight:218};
type Storage=Pick<globalThis.Storage,'getItem'|'setItem'>;
const key=(scope:string)=>`jt808.workbench-layout.v1:${scope}`;
const size=(value:unknown,fallback:number,min:number,max:number)=>typeof value==='number'&&Number.isFinite(value)?Math.round(Math.min(max,Math.max(min,value))):fallback;
export function readWorkbenchLayout(scope:string,storage?:Storage):WorkbenchLayout {
 try{
  const raw=JSON.parse((storage??localStorage).getItem(key(scope))??'null');
  if(!raw||raw.version!==1)return {...defaultWorkbenchLayout};
  return {...(raw.leftTool==='lab'?{leftTool:'lab' as const}:{}),projects:typeof raw.projects==='boolean'?raw.projects:true,right:['inspector','help'].includes(raw.right)?raw.right:null,bottom:['runs','notifications'].includes(raw.bottom)?raw.bottom:null,
   leftWidth:size(raw.leftWidth,252,200,480),rightWidth:size(raw.rightWidth,292,240,480),bottomHeight:size(raw.bottomHeight,218,120,600)};
 }catch{return {...defaultWorkbenchLayout};}
}
export function writeWorkbenchLayout(scope:string,layout:WorkbenchLayout,storage?:Storage){
 try{(storage??localStorage).setItem(key(scope),JSON.stringify({version:1,leftTool:layout.leftTool,projects:layout.projects,right:layout.right,bottom:layout.bottom,leftWidth:layout.leftWidth,rightWidth:layout.rightWidth,bottomHeight:layout.bottomHeight}));}catch{/* A blocked/full preference store must not prevent using tools. */}
}
export function toggleTool<T extends string>(current:T|null,next:T):T|null{return current===next?null:next;}
/** Keep a useful editor on smaller windows without overwriting the preferred sizes. */
export function dockSizes(layout:WorkbenchLayout,width:number,height:number){
 const compact=width<920;
 const budget=Math.max(0,width-76-360-10);
 const minimum=(layout.projects?200:0)+(layout.right?240:0);
 const extra=(layout.projects?layout.leftWidth-200:0)+(layout.right?layout.rightWidth-240:0);
 const ratio=extra?Math.min(1,Math.max(0,budget-minimum)/extra):1;
 return {compact,left:layout.projects?Math.round(compact?Math.min(layout.leftWidth,Math.max(200,width-76)):200+(layout.leftWidth-200)*ratio):0,
  right:layout.right?Math.round(compact?Math.min(layout.rightWidth,Math.max(200,width-76)):240+(layout.rightWidth-240)*ratio):0,
  bottom:Math.min(layout.bottomHeight,Math.max(100,height-180))};
}

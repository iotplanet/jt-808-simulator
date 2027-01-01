import type {ByteRange,CodecInspection,TraceField} from './contracts.ts';
import type {GridModel} from './hex-grid-model.ts';

export type FieldRegion='header'|'body'|'checksum';
export interface FieldNode {
 id:string;
 path:string;
 key:string;
 region:FieldRegion;
 parent?:FieldNode;
 children:FieldNode[];
 field?:TraceField;
 ranges:ByteRange[];
 frame?:number;
}
export interface FieldRow {node:FieldNode;depth:number;expanded:boolean;match:boolean}
export type Expansion={all?:boolean;branches:Record<string,boolean>};

// Body attributes and the decoded bit fields can cover the same bytes.
// Union only overlapping or adjacent intervals, keeping gaps out of the grid.
export function mergeRanges(ranges:ByteRange[]){
 const result:ByteRange[]=[];
 for(const {start,end} of ranges.slice().sort((a,b)=>a.start-b.start)){
  if(start===end)continue;
  const last=result.at(-1);
  if(last&&start<=last.end)last.end=Math.max(last.end,end);
  else result.push({start,end});
 }
 return result;
}

const attributes=new Set(['bodyLength','encryption','versionFlag','reserved']);
export function buildFieldTree(inspection:CodecInspection,model:GridModel,view:string,frame:number){
 const roots:FieldNode[]=[],nodes=new Map<string,FieldNode>(),byField=new Map<TraceField,FieldNode>();
 const logical=view==='reassembled',prefix='frames['+frame+'].';
 const multipart=inspection.frames.length>1;
 function add(path:string,key:string,region:FieldRegion,parent?:FieldNode,field?:TraceField,index?:number){
  const existing=nodes.get(path);
  if(existing&&!field)return existing;
  // Never identify a leaf by its displayed name. Repeated paths need their own row.
  const id=existing?path+'#'+index:path;
  const node:FieldNode={id,path,key,region,parent,children:[],field,ranges:field?model.ranges(field):[]};
  nodes.set(id,node);
  if(field)byField.set(field,node);
  (parent?parent.children:roots).push(node);
  return node;
 }
 const header=logical?undefined:add(prefix+'header','header','header');
 const body=add('body','body','body');
 inspection.fields.forEach((field,index)=>{
  const path=field.path;
  if(field.span.view==='reassembled'){
   const parts=path.replace(/^body\./,'').split('.');
   let parent=body;
   for(const part of parts.slice(0,-1)){
    const list=part.match(/^(.+)\[\d+\]$/);
    const path=parent.path+'.'+part;
    if(list)parent=add(parent.path+'.'+list[1],list[1],'body',parent);
    parent=add(path,part,'body',parent);
   }
   const key=parts.at(-1)!;
   if(key.startsWith('ids['))parent=add(parent.path+'.ids','ids','body',parent);
   add(path,key,'body',parent,field,index);
   return;
  }
  if(!header||!path.startsWith(prefix))return;
  const suffix=path.slice(prefix.length),key=suffix.split('.').at(-1)!;
  if(suffix==='body'){
   if(multipart)add(path,'fragment','body',body,field,index);
   else {body.field=field;body.ranges=model.ranges(field);byField.set(field,body);}
  }else if(suffix==='checksum')add(path,key,'checksum',undefined,field,index);
  else{
   let parent=header;
   if(attributes.has(key))parent=nodes.get(header.path+'.properties')??header;
   if(suffix.startsWith('header.packet.'))parent=add(header.path+'.packet','packet','header',header);
   add(path,key,'header',parent,field,index);
  }
 });
 function collect(node:FieldNode){
  for(const child of node.children)collect(child);
  if(!node.field)node.ranges=mergeRanges(node.children.flatMap(child=>child.ranges));
  node.frame=node.field?.wireRanges[0]?.frame??node.children.find(child=>child.frame!==undefined)?.frame;
 }
 roots.forEach(collect);
 if(logical&&model.size)body.ranges=[{start:0,end:model.size}];
 return {roots,nodes,byField};
}
export type FieldTreeModel=ReturnType<typeof buildFieldTree>;

export function visibleFields(tree:FieldTreeModel,expansion:Expansion,query:string,label:(node:FieldNode)=>string){
 const needle=query.trim().toLowerCase();
 const rows:FieldRow[]=[];
 function visit(node:FieldNode,depth:number,matched=false){
  const {field,children,key}=node;
  const open=expansion.branches[node.id]??expansion.all??(depth===0||key==='position'||key==='packet'||key==='records[0]');
  const row={node,depth,expanded:!!children.length&&(!!needle||open),match:false};
  const start=rows.length;
  rows.push(row);
  if(needle&&!matched){
   row.match=node.path.toLowerCase().includes(needle)||node.field?.path.toLowerCase().includes(needle)||label(node).toLowerCase().includes(needle)||
    !!field&&(!children.length||key==='properties')&&(field.rawHex.toLowerCase().includes(needle)||
     String(field.value).toLowerCase().includes(needle)||displayValue(node).toLowerCase().includes(needle));
   matched=row.match;
  }
  if(row.expanded)for(const child of children)visit(child,depth+1,matched);
  if(needle&&!matched&&rows.length===start+1)rows.pop();
 }
 for(const root of tree.roots)visit(root,0);
 return rows;
}

export function displayValue(node:FieldNode){
 const {key,field,parent}=node;
 if(!field)return '';
 const value=field.value;
 if(key==='time'&&value&&typeof value==='object'&&!Array.isArray(value)){
  const pad=(name:string)=>String(value[name]).padStart(2,'0');
  return ['year','month','day'].map(pad).join('-')+' '+['hour','minute','second'].map(pad).join(':');
 }
 if(typeof value!=='number')return typeof value==='string'?value:JSON.stringify(value);
 switch(key){
  case 'latitude':
  case 'longitude':{
   const status=parent?.children.find(child=>child.key==='status')?.field?.value;
   const sign=typeof status==='number'&&(status&(key==='latitude'?4:8))?-1:1;
   return (sign*value/1e6).toFixed(6)+'°';
  }
  case 'altitude':return value+' m';
  case 'speed':return (value/10).toFixed(1)+' km/h';
  case 'direction':return value+'°';
  case 'bodyLength':case 'length':case 'authenticationCodeLength':case 'firmwareVersionLength':case 'hardwareVersionLength':return value+' B';
  case 'messageId':case 'replyMessageId':case 'properties':case 'checksum':case 'alarm':case 'status':case 'flags':case 'id':return '0x'+field.rawHex;
  default:return key.startsWith('ids[')?'0x'+field.rawHex:String(value);
 }
}

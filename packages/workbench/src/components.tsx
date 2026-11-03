import {memo,useMemo,useState,type ReactNode} from "react";
export function Panel({title,description,actions,children,className=""}:{title:string;label?:string;description?:string;actions?:ReactNode;children:ReactNode;className?:string}) {
  return <section className={`panel ${className}`}><header className="panel-heading"><div><h2>{title}</h2>{description&&<p className="panel-description">{description}</p>}</div>{actions}</header>{children}</section>;
}
export const JsonEditor=memo(function JsonEditor({value,onChange,label,rows=14}:{value:string;onChange:(value:string)=>void;label:string;rows?:number}) {return <textarea className="code-editor" aria-label={label} value={value} onChange={event=>onChange(event.target.value)} rows={rows} spellCheck={false}/>;});
export const JsonView=memo(function JsonView({value}:{value:unknown}) {
  const text=useMemo(()=>JSON.stringify(value,null,2)??"",[value]);
  return <><pre className="json-view">{text.slice(0,65536)}</pre>{text.length>65536&&<p className="hint json-truncated">预览显示前 64 KiB，完整数据请下载报告。</p>}</>;
});
export function LazyDetails({summary,children}:{summary:string;children:ReactNode}) {
  const [open,setOpen]=useState(false);
  return <details className="raw-details" onToggle={event=>setOpen(event.currentTarget.open)}><summary>{summary}</summary>{open&&children}</details>;
}
export function Empty({children}:{children:ReactNode}) {return <div className="empty-state"><span>◇</span><p>{children}</p></div>;}
export type Perform=(work:()=>Promise<unknown>,success?:string)=>Promise<void>;

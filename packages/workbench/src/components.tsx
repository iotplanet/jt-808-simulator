import type { ReactNode } from "react";
export function Panel({title,label,actions,children,className=""}:{title:string;label?:string;actions?:ReactNode;children:ReactNode;className?:string}) {
  return <section className={`panel ${className}`}><header className="panel-heading"><div>{label&&<span className="eyebrow">{label}</span>}<h2>{title}</h2></div>{actions}</header>{children}</section>;
}
export function JsonEditor({value,onChange,label,rows=14}:{value:string;onChange:(value:string)=>void;label:string;rows?:number}) {return <textarea className="code-editor" aria-label={label} value={value} onChange={event=>onChange(event.target.value)} rows={rows} spellCheck={false}/>;}
export function JsonView({value}:{value:unknown}) {return <pre className="json-view">{JSON.stringify(value,null,2)}</pre>;}
export function Empty({children}:{children:ReactNode}) {return <div className="empty-state"><span>◇</span><p>{children}</p></div>;}
export type Perform=(work:()=>Promise<unknown>,success?:string)=>Promise<void>;

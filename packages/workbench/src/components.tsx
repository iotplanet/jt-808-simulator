import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {memo,useMemo,type ReactNode} from "react";
import {Details} from "./ui";
import {CodeEditor,type CodeEditorProps} from "./code-editor";
export function Panel({title,description,actions,children,className=""}:{title:string;label?:string;description?:string;actions?:ReactNode;children:ReactNode;className?:string}) {
 useWorkbenchTranslation();
  return <section className={`panel ${className}`}><header className="panel-heading"><div><h2>{title}</h2>{description&&<p className="panel-description">{description}</p>}</div>{actions}</header>{children}</section>;
}
export const JsonEditor=memo(function JsonEditor(props:Omit<CodeEditorProps,'readOnly'> & {onChange:(value:string)=>void}) {
 useWorkbenchTranslation();return <CodeEditor {...props}/>;});
export const JsonView=memo(function JsonView({value,stateId,label=t('common:jsonDetails'),fill=false}:{value:unknown;stateId?:string;label?:string;fill?:boolean}) {
 useWorkbenchTranslation();
  const text=useMemo(()=>JSON.stringify(value,null,2)??"",[value]);
  const preview=text.slice(0,65536);
  return <><CodeEditor stateId={stateId} className="json-view" label={label} value={preview} readOnly fill={fill} rows={Math.min(18,preview.split('\n').length)}/>{text.length>65536&&<p className="hint json-truncated">{t('common:truncated')}</p>}</>;
});
export function LazyDetails({stateId,summary,children}:{stateId?:string;summary:string;children:ReactNode}) {
 useWorkbenchTranslation();return <Details stateId={stateId} className="raw-details" summary={summary}>{children}</Details>;}
export function Empty({children}:{children:ReactNode}) {
 useWorkbenchTranslation();return <div className="empty-state"><span>◇</span><p>{children}</p></div>;}
export type Perform=(work:()=>Promise<unknown>,success?:string)=>Promise<void>;

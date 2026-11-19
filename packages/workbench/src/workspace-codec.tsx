import {DiagnosticDetails} from './diagnostic-details';
import {useWorkbenchTranslation} from './localization-react';
import {formatNumber,translate as t} from './localization.ts';
import {useEffect,useLayoutEffect,useRef,useState,type CSSProperties} from 'react';
import {Chip} from '@heroui/react/chip';
import {ComboBox} from '@heroui/react/combo-box';
import {Drawer} from '@heroui/react/drawer';
import {Header} from '@heroui/react/header';
import {ListBox} from '@heroui/react/list-box';
import {Popover} from '@heroui/react/popover';
import {Radio} from '@heroui/react/radio';
import {RadioGroup} from '@heroui/react/radio-group';
import {Table} from '@heroui/react/table';
import {ToggleButton} from '@heroui/react/toggle-button';
import {ToggleButtonGroup} from '@heroui/react/toggle-button-group';
import {ArrowDownLeft,ArrowRight,ArrowUpRight,Binary,BookOpen,Braces,Check,Info,Layers,ScanLine,Search,X} from 'lucide-react';
import type {Capabilities,CodecInspection,CodecMessage,Edition,HostAdapter,TraceField} from './contracts';
import {Button,Input,Label,Select,SelectOption} from './ui';
import {JsonEditor,JsonView,type Perform} from './components';
import {CodeEditor} from './code-editor';
import {EditorPaneResize} from './editor-pane-resize';
import {InlineAlert} from './inline-alert';
import {ProjectToolTabs} from './project-tool-tabs';
import {useViewState} from './view-state';
import {codecTemplate,codecTemplates,createCodecTemplate} from './codec-templates';
import './workspace-codec.css';

const resultTools=[['trace','codec:trace'],['message','codec:messageJson'],['frames','codec:frames']] as const;
type ResultTool=(typeof resultTools)[number][0];
export interface CodecDraft {version:Edition;id:number;structured:string;hex:string;inputTab:string}
export function CodecWorkspace({adapter,capabilities,perform,busy,initialDraft,onDraftChange}:{adapter:HostAdapter;capabilities?:Capabilities;perform:Perform;busy:boolean;initialDraft?:CodecDraft;onDraftChange?:(draft:CodecDraft)=>void}){
 useWorkbenchTranslation();
 const [version,setVersion]=useViewState<Edition>('version',initialDraft?.version??'2019'),[id,setId]=useViewState('messageId',initialDraft?.id??0x0200);
 const [structured,setStructured]=useViewState('structured',initialDraft?.structured??JSON.stringify(createCodecTemplate('2019',0x0200),null,2)),[hex,setHex]=useViewState('hex',initialDraft?.hex??''),[inputTab,setInputTab]=useViewState('inputTab',initialDraft?.inputTab??'structured');
 const [inspection,setInspection]=useViewState<CodecInspection|undefined>('inspection',undefined,'data'),[selected,setSelected]=useViewState<TraceField>('field'),[frame,setFrame]=useViewState('frame',0),[view,setView]=useViewState('byteView','wire'),[dirty,setDirty]=useViewState('dirty',true);
 const [resultTool,setResultTool]=useViewState<ResultTool>('resultTool','trace'),[area,setArea]=useViewState('area','input'),[paneWidth,setPaneWidth]=useViewState('inputWidth',460);
 const root=useRef<HTMLDivElement>(null),latest=useRef({structured,hex,version}),mounted=useRef(true);latest.current={structured,hex,version};
 const [width,setWidth]=useState(0),[support,setSupport]=useState(false);
 const narrow=width>0&&width<880,inputWidth=Math.min(paneWidth,Math.max(340,width-400));
 const draftChanged=useRef(onDraftChange);draftChanged.current=onDraftChange;
 useEffect(()=>{draftChanged.current?.({version,id,structured,hex,inputTab});},[version,id,structured,hex,inputTab]);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useLayoutEffect(()=>{const element=root.current;if(!element)return;setWidth(element.clientWidth);const observer=new ResizeObserver(entries=>setWidth(entries[0].contentRect.width));observer.observe(element);return()=>observer.disconnect();},[]);
 function loadTemplate(edition:Edition,messageId:number){if(!codecTemplate(messageId)?.versions.includes(edition))messageId=0x0200;setVersion(edition);setId(messageId);setStructured(JSON.stringify(createCodecTemplate(edition,messageId),null,2));setDirty(true);}
 const encode=()=>perform(async()=>{
  const result=await adapter.call('codecEncode',{message:JSON.parse(structured) as CodecMessage});if(!mounted.current)return;
  const changed=latest.current.structured!==structured||latest.current.hex!==hex||latest.current.version!==version;
  setInspection(result);if(!changed)setHex(result.frames.join('\n'));setSelected(undefined);setFrame(0);setDirty(changed);if(narrow)setArea('result');
 });
 const decode=()=>perform(async()=>{
  const result=await adapter.call('codecDecode',{hex,version});if(!mounted.current)return;
  const changed=latest.current.structured!==structured||latest.current.hex!==hex||latest.current.version!==version;
  setInspection(result);if(result.body&&!changed)setStructured(JSON.stringify({header:result.header,body:result.body,maxBodyBytesPerFrame:1023},null,2));setSelected(undefined);setFrame(0);setDirty(changed);if(narrow)setArea('result');
 });
 return <section className={`codec-workspace${narrow?' is-narrow':''}`} aria-label={t('codec:workspace')}>
  <header className="codec-heading"><div className="codec-heading-title"><Braces size={20}/><div><h2>{t('codec:title')}</h2><p>{t('codec:subtitle')}</p></div></div><div className="codec-heading-actions"><Chip size="sm" variant="soft" color="accent">{t('codec:offline')}</Chip><Button variant="ghost" onPress={()=>setSupport(true)}><BookOpen size={14}/>{t('codec:support')}</Button></div></header>
  <div className="codec-toolbar" role="toolbar" aria-label={t('codec:actions')}>
   <RadioGroup variant="secondary" orientation="horizontal" aria-label={t('codec:editorVersion')} value={version} onChange={value=>loadTemplate(value as Edition,id)}><Label>{t('codec:version')}</Label><div className="codec-version-options">{(['2011','2013','2019'] as const).map(edition=><Radio key={edition} value={edition}><Radio.Content><Radio.Control><Radio.Indicator/></Radio.Control><Label>{edition}</Label></Radio.Content></Radio>)}</div></RadioGroup>
   <CodecTemplatePicker key={version} version={version} id={id} onChange={messageId=>loadTemplate(version,messageId)}/>
   <Popover><Button variant="ghost" isIconOnly aria-label={t('codec:help')}><Info size={15}/></Button><Popover.Content placement="bottom"><Popover.Dialog className="codec-help"><Popover.Heading>{t('codec:help')}</Popover.Heading><p>{t('codec:templateHelp')}</p><p>{t('codec:templateCoverage')}</p><p>{t('codec:offlineHelp')}</p></Popover.Dialog></Popover.Content></Popover>
   <div className="codec-primary-actions"><Button variant="secondary" tone="accent" isDisabled={busy||!hex.trim()} onPress={()=>void decode()}><ArrowDownLeft size={14}/>{t('codec:decode')}</Button><Button variant="primary" isDisabled={busy} onPress={()=>void encode()}><ArrowUpRight size={14}/>{t('codec:encode')}</Button></div>
  </div>
  {narrow&&<ToggleButtonGroup className="codec-area-switch" aria-label={t('codec:area')} size="sm" selectionMode="single" disallowEmptySelection selectedKeys={[area]} onSelectionChange={keys=>setArea(String([...keys][0]))}><ToggleButton id="input"><Braces size={14}/>{t('codec:input')}</ToggleButton><ToggleButton id="result"><ScanLine size={14}/>{t('codec:result')}</ToggleButton></ToggleButtonGroup>}
  <div ref={root} className="codec-panes" style={{'--codec-input-width':`${inputWidth}px`} as CSSProperties}>
   <section className="codec-input-pane" aria-label={t('codec:inputRegion')} hidden={narrow&&area!=='input'}>
    <ProjectToolTabs stateId="codec-input" label={t('codec:inputFormat')} tabs={[["structured",t('codec:structured')],["hex",t('codec:rawUpper')]] as const} active={inputTab==='hex'?'hex':'structured'} onSelect={setInputTab} className="codec-input-tools" panelClassName="codec-editor-panel">
     {inputTab==='structured'?<JsonEditor stateId="workspace-codec:jsoneditor:1" value={structured} onChange={value=>{setStructured(value);setDirty(true);}} label={t('codec:structuredMessage')} fill/>:<JsonEditor stateId="workspace-codec:jsoneditor:2" value={hex} onChange={value=>{setHex(value);setDirty(true);}} label={t('codec:rawHex')} language="hex" fill/>}
    </ProjectToolTabs>
    <footer className="codec-input-footer"><span>{inputTab==='hex'?t('codec:hexHint'):t('codec:jsonHint')}</span>{inspection&&<Chip size="sm" variant="soft" color={dirty?'warning':'success'}>{dirty?t('codec:modified'):<><Check size={11}/>{t('codec:updated')}</>}</Chip>}</footer>
   </section>
   {!narrow&&<EditorPaneResize label={t('codec:inputWidth')} value={inputWidth} onChange={setPaneWidth} min={340} max={Math.max(340,width-400)} initial={460}/>}
   <section className="codec-result-pane" aria-label={t('codec:resultRegion')} hidden={narrow&&area!=='result'}>
    <ProjectToolTabs stateId="codec-result" label={t('codec:resultViews')} tabs={resultTools.map(([key,label])=>[key,t(label)] as const)} active={resultTool} onSelect={setResultTool} className="codec-result-tools" panelClassName="codec-result-panel">
     {!inspection?<div className="codec-result-empty"><InlineAlert status="accent" role="status" title={t('codec:waiting')}>{t('codec:waitingHint')}</InlineAlert></div>:<>
      <div className="codec-result-context"><Chip size="sm" variant="soft" color="accent">0x{inspection.header.messageId.toString(16).toUpperCase().padStart(4,'0')}</Chip><Chip size="sm" variant="soft">{inspection.header.version??t('codec:unspecifiedVersion')}</Chip><span>{t('codec:resultSummary',{frames:formatNumber(inspection.frames.length),bytes:formatNumber(inspection.bodyHex.length/2)})}</span>{dirty&&<Chip size="sm" variant="soft" color="warning">{t('codec:previousResult')}</Chip>}</div>
      {inspection.error&&<InlineAlert className="codec-result-notice" status="warning" role="status" title={t('codec:incompleteBody')}><DiagnosticDetails error={inspection.error} stateId="codec-diagnostic"/></InlineAlert>}
      {resultTool==='trace'?<CodecTrace {...{inspection,selected,frame,view}} onSelect={field=>{setSelected(field);if(field?.wireRanges[0])setFrame(field.wireRanges[0].frame);}} onFrame={setFrame} onView={setView}/>:resultTool==='message'?<JsonView stateId="workspace-codec:jsonview:3" label={t('codec:message')} value={{header:inspection.header,body:inspection.body}} fill/>:<CodeEditor stateId="workspace-codec:codeeditor:4" label={t('codec:rawFrames')} language="hex" readOnly value={inspection.frames.join('\n')} fill/>}
     </>}
    </ProjectToolTabs>
   </section>
  </div>
  <Drawer.Backdrop isOpen={support} onOpenChange={setSupport}><Drawer.Content placement="right"><Drawer.Dialog className="codec-support-drawer" aria-label={t('codec:supportMatrix')}><Drawer.Header><div><Drawer.Heading><BookOpen size={17}/>{t('codec:supportMatrix')}</Drawer.Heading><p>{t('codec:supportDescription')}</p></div><Button variant="ghost" isIconOnly aria-label={t('codec:closeSupport')} onPress={()=>setSupport(false)}><X size={16}/></Button></Drawer.Header><Drawer.Body><CodecSupport capabilities={capabilities}/></Drawer.Body></Drawer.Dialog></Drawer.Content></Drawer.Backdrop>
 </section>;
}

function CodecTemplatePicker({version,id,onChange}:{version:Edition;id:number;onChange:(id:number)=>void}){
 useWorkbenchTranslation();
 return <ComboBox variant="secondary" className="codec-template" value={`template:${id}`} onChange={key=>{if(key!==null)onChange(Number(String(key).slice('template:'.length)));}} defaultFilter={(text,query)=>text.toLowerCase().includes(query.trim().toLowerCase())} allowsEmptyCollection>
  <Label>{t('codec:template')}</Label><ComboBox.InputGroup><Search className="codec-template-search-icon" size={14} aria-hidden="true"/><Input placeholder={t('codec:searchPlaceholder')} autoComplete="off" spellCheck={false} onFocus={event=>event.currentTarget.select()}/><ComboBox.Trigger aria-label={t('codec:template')}/></ComboBox.InputGroup>
  <ComboBox.Popover className="codec-template-popover"><ListBox renderEmptyState={()=><InlineAlert status="accent" title={t('codec:noTemplate')}>{t('codec:searchHint')}</InlineAlert>}>
   {(['uplink','downlink'] as const).map(direction=><ListBox.Section key={direction}><Header>{direction==='uplink'?t('codec:uplink'):t('codec:downlink')}</Header>{codecTemplates.filter(item=>item.direction===direction).map(item=>{
    const label=`0x${item.messageId.toString(16).toUpperCase().padStart(4,'0')} ${item.title}`;
    return <ListBox.Item key={item.messageId} id={`template:${item.messageId}`} data-value={item.messageId} textValue={label} isDisabled={!item.versions.includes(version)}><span className="codec-template-option"><span>{label}</span>{item.versions.length<3&&<Chip size="sm" variant="soft">{item.versions.join(' / ')}</Chip>}</span><ListBox.ItemIndicator/></ListBox.Item>;
   })}</ListBox.Section>)}
  </ListBox></ComboBox.Popover>
 </ComboBox>;
}

function CodecTrace({inspection,selected,frame,view,onSelect,onFrame,onView}:{inspection:CodecInspection;selected?:TraceField;frame:number;view:string;onSelect:(field:TraceField|undefined)=>void;onFrame:(frame:number)=>void;onView:(view:string)=>void}){
 useWorkbenchTranslation();
 const byteRoot=useRef<HTMLDivElement>(null),fieldRoot=useRef<HTMLDivElement>(null);
 const currentHex=view==='reassembled'?inspection.bodyHex:view==='unescaped'?inspection.unescapedFrames[frame]:inspection.frames[frame];
 const bytes=currentHex?.match(/../g)??[],wireMap:{start:number;end:number}[]=[],wire=inspection.frames[frame]?.match(/../g)??[];
 for(let index=1;index<wire.length-1;index++){const start=index;if(wire[index]==='7D')index++;wireMap.push({start,end:index+1});}
 const contains=(field:TraceField,index:number)=>view==='reassembled'?field.span.view==='reassembled'&&index>=field.span.range.start&&index<field.span.range.end:field.wireRanges.some(mapping=>mapping.frame===frame&&(view==='wire'?index>=mapping.range.start&&index<mapping.range.end:(wireMap[index]?.start??-1)>=mapping.range.start&&(wireMap[index]?.start??-1)<mapping.range.end));
 useLayoutEffect(()=>{
  for(const [element,selector] of [[byteRoot.current,'.highlight'],[fieldRoot.current,'.active']] as const){if(!element)continue;const target=element.querySelector<HTMLElement>(selector);if(!target)continue;const outer=element.getBoundingClientRect(),inner=target.getBoundingClientRect();if(inner.top<outer.top)element.scrollTop-=outer.top-inner.top;else if(inner.bottom>outer.bottom)element.scrollTop+=inner.bottom-outer.bottom;}
 },[selected,frame,view]);
 return <div className="codec-trace">
  <div className="codec-byte-inspector"><div className="codec-byte-toolbar"><Binary size={14}/><Select variant="secondary" aria-label={t('codec:byteView')} value={view} onValueChange={onView}><SelectOption value="wire">{t('codec:wire')}</SelectOption><SelectOption value="unescaped">{t('codec:unescaped')}</SelectOption><SelectOption value="reassembled">{t('codec:reassembled')}</SelectOption></Select>{inspection.frames.length>1&&<Select variant="secondary" aria-label={t('codec:fragment')} value={frame} disabled={view==='reassembled'} onValueChange={value=>onFrame(Number(value))}>{inspection.frames.map((_,index)=><SelectOption key={index} value={index}>{t('codec:frameNumber',{index:index+1})}</SelectOption>)}</Select>}</div>
   <div ref={byteRoot} className="hex-grid codec-hex-grid" role="group" aria-label={t('codec:byteMap')}><div className="codec-byte-columns" aria-hidden="true"><span>{t('codec:offset')}</span>{Array.from({length:8},(_,i)=><span key={i}>{i.toString(16).padStart(2,'0').toUpperCase()}</span>)}</div>{Array.from({length:Math.ceil(bytes.length/8)},(_,row)=><div key={row} className="codec-byte-row"><code aria-hidden="true">{(row*8).toString(16).toUpperCase().padStart(4,'0')}</code>{bytes.slice(row*8,row*8+8).map((byte,column)=>{const index=row*8+column,highlight=Boolean(selected&&contains(selected,index));return <Button key={index} variant={highlight?'secondary':'ghost'} tone={highlight?'accent':byte==='7E'?'warning':undefined} size="sm" isIconOnly className={`hex-byte${byte==='7E'?' boundary':''}${highlight?' highlight':''}`} aria-label={t('codec:byteLabel',{index:index,byte:byte})} aria-pressed={highlight} title={t('codec:offsetLabel',{index:index})} onPress={()=>{const matches=inspection.fields.filter(field=>contains(field,index));onSelect(matches.sort((a,b)=>(a.span.range.end-a.span.range.start)-(b.span.range.end-b.span.range.start))[0]);}}>{byte}</Button>;})}</div>)}</div>
  </div>
  <div className="codec-field-inspector"><header><strong><Layers size={14}/>{t('codec:fieldMap')}</strong><span>{t('codec:fieldCount',{count:inspection.fields.length})}</span></header><div ref={fieldRoot} className="field-list">{inspection.fields.map((field,index)=><Button key={index} variant={selected?.path===field.path?'secondary':'ghost'} tone={selected?.path===field.path?'accent':undefined} className={`field-row${selected?.path===field.path?' active':''}`} onPress={()=>onSelect(field)}><span className="field-path">{field.path}</span><span className="field-value"><span title={JSON.stringify(field.value)}>{JSON.stringify(field.value)}</span><code>[{field.span.range.start}, {field.span.range.end})</code></span></Button>)}</div></div>
  <footer className="hex-caption">{selected?<><span><ArrowRight size={12}/><code>{selected.path}</code></span><code>{selected.rawHex}</code></>:t('codec:selectHint')}</footer>
 </div>;
}
function CodecSupport({capabilities}:{capabilities?:Capabilities}){
 useWorkbenchTranslation();
 if(!capabilities)return <InlineAlert status="accent" title={t('codec:waitCapabilities')}>{t('codec:capabilitiesHint')}</InlineAlert>;
 return <><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label={t('codec:supportMatrix')}><Table.Header><Table.Column id="id" isRowHeader>{t('codec:messageId')}</Table.Column><Table.Column id="name">{t('codec:commonMessage')}</Table.Column><Table.Column id="2011">2011</Table.Column><Table.Column id="2013">2013</Table.Column><Table.Column id="2019">2019</Table.Column></Table.Header><Table.Body>{capabilities.messages.map(item=><Table.Row key={item.messageId}><Table.Cell><code className="codec-message-id">0x{item.messageId.toString(16).toUpperCase().padStart(4,'0')}</code></Table.Cell><Table.Cell>{codecTemplate(item.messageId)?.title??item.name}</Table.Cell>{(['2011','2013','2019'] as const).map(edition=><Table.Cell key={edition}><Chip size="sm" variant="soft" color={item.versions.includes(edition)?'success':'default'}>{item.versions.includes(edition)?t('codec:supported'):'—'}</Chip></Table.Cell>)}</Table.Row>)}</Table.Body></Table.Content></Table.ScrollContainer></Table><p className="hint">{t('codec:versionHint')}</p></>;
}

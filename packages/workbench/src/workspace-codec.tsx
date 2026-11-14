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

const resultTools=[['trace','字段与字节'],['message','消息 JSON'],['frames','原始帧']] as const;
type ResultTool=(typeof resultTools)[number][0];
export interface CodecDraft {version:Edition;id:number;structured:string;hex:string;inputTab:string}
export function CodecWorkspace({adapter,capabilities,perform,busy,initialDraft,onDraftChange}:{adapter:HostAdapter;capabilities?:Capabilities;perform:Perform;busy:boolean;initialDraft?:CodecDraft;onDraftChange?:(draft:CodecDraft)=>void}){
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
 return <section className={`codec-workspace${narrow?' is-narrow':''}`} aria-label="离线编解码工作区">
  <header className="codec-heading"><div className="codec-heading-title"><Braces size={20}/><div><h2>报文工作台</h2><p>离线编解码 · 字段与字节定位</p></div></div><div className="codec-heading-actions"><Chip size="sm" variant="soft" color="accent">离线工具</Chip><Button variant="ghost" onPress={()=>setSupport(true)}><BookOpen size={14}/>消息支持</Button></div></header>
  <div className="codec-toolbar" role="toolbar" aria-label="编解码操作">
   <RadioGroup variant="secondary" orientation="horizontal" aria-label="编辑器协议版本" value={version} onChange={value=>loadTemplate(value as Edition,id)}><Label>协议版本</Label><div className="codec-version-options">{(['2011','2013','2019'] as const).map(edition=><Radio key={edition} value={edition}><Radio.Content><Radio.Control><Radio.Indicator/></Radio.Control><Label>{edition}</Label></Radio.Content></Radio>)}</div></RadioGroup>
   <CodecTemplatePicker key={version} version={version} id={id} onChange={messageId=>loadTemplate(version,messageId)}/>
   <Popover><Button variant="ghost" isIconOnly aria-label="编解码使用说明"><Info size={15}/></Button><Popover.Content placement="bottom"><Popover.Dialog className="codec-help"><Popover.Heading>编解码使用说明</Popover.Heading><p>更换协议或模板会载入示例，替换结构化 JSON；原始 Hex 保持不变。编码以 JSON 中的消息头为准，解码使用所选协议区分 2011 / 2013。</p><p>模板覆盖已支持消息，按终端上行 / 平台下行分组。不适用的版本不可选；切换版本后，若当前模板不适用则载入位置汇报。</p><p>这里只检查报文，不建立连接。在线发送请前往终端监控。</p></Popover.Dialog></Popover.Content></Popover>
   <div className="codec-primary-actions"><Button variant="secondary" tone="accent" isDisabled={busy||!hex.trim()} onPress={()=>void decode()}><ArrowDownLeft size={14}/>解码 Hex</Button><Button variant="primary" isDisabled={busy} onPress={()=>void encode()}><ArrowUpRight size={14}/>编码</Button></div>
  </div>
  {narrow&&<ToggleButtonGroup className="codec-area-switch" aria-label="报文工作区" size="sm" selectionMode="single" disallowEmptySelection selectedKeys={[area]} onSelectionChange={keys=>setArea(String([...keys][0]))}><ToggleButton id="input"><Braces size={14}/>输入</ToggleButton><ToggleButton id="result"><ScanLine size={14}/>结果</ToggleButton></ToggleButtonGroup>}
  <div ref={root} className="codec-panes" style={{'--codec-input-width':`${inputWidth}px`} as CSSProperties}>
   <section className="codec-input-pane" aria-label="报文输入" hidden={narrow&&area!=='input'}>
    <ProjectToolTabs label="报文输入格式" tabs={[["structured","结构化 JSON"],["hex","原始 HEX"]] as const} active={inputTab==='hex'?'hex':'structured'} onSelect={setInputTab} className="codec-input-tools" panelClassName="codec-editor-panel">
     {inputTab==='structured'?<JsonEditor value={structured} onChange={value=>{setStructured(value);setDirty(true);}} label="结构化消息" fill/>:<JsonEditor value={hex} onChange={value=>{setHex(value);setDirty(true);}} label="原始 Hex" language="hex" fill/>}
    </ProjectToolTabs>
    <footer className="codec-input-footer"><span>{inputTab==='hex'?'输入一条完整消息，分包可按顺序合并。':'可编辑完整消息头与消息体。'}</span>{inspection&&<Chip size="sm" variant="soft" color={dirty?'warning':'success'}>{dirty?'输入已修改':<><Check size={11}/>结果已更新</>}</Chip>}</footer>
   </section>
   {!narrow&&<EditorPaneResize label="报文输入区宽度" value={inputWidth} onChange={setPaneWidth} min={340} max={Math.max(340,width-400)} initial={460}/>}
   <section className="codec-result-pane" aria-label="编解码结果" hidden={narrow&&area!=='result'}>
    <ProjectToolTabs label="编解码结果视图" tabs={resultTools} active={resultTool} onSelect={setResultTool} className="codec-result-tools" panelClassName="codec-result-panel">
     {!inspection?<div className="codec-result-empty"><InlineAlert status="accent" role="status" title="等待编解码">编辑 JSON 后点击“编码”，或输入原始 Hex 后点击“解码 Hex”。字段映射与消息内容将在这里展示。</InlineAlert></div>:<>
      <div className="codec-result-context"><Chip size="sm" variant="soft" color="accent">0x{inspection.header.messageId.toString(16).toUpperCase().padStart(4,'0')}</Chip><Chip size="sm" variant="soft">{inspection.header.version??'未指定版本'}</Chip><span>{inspection.frames.length} 帧 · 消息体 {inspection.bodyHex.length/2} 字节</span>{dirty&&<Chip size="sm" variant="soft" color="warning">上次输入的结果</Chip>}</div>
      {inspection.error&&<InlineAlert className="codec-result-notice" status="warning" role="status" title="消息体未完整解析"><code>{inspection.error.category}</code> · {inspection.error.message}{inspection.error.path&&<code>{inspection.error.path}</code>}</InlineAlert>}
      {resultTool==='trace'?<CodecTrace {...{inspection,selected,frame,view}} onSelect={field=>{setSelected(field);if(field?.wireRanges[0])setFrame(field.wireRanges[0].frame);}} onFrame={setFrame} onView={setView}/>:resultTool==='message'?<JsonView label="编解码消息" value={{header:inspection.header,body:inspection.body}} fill/>:<CodeEditor label="编解码原始帧" language="hex" readOnly value={inspection.frames.join('\n')} fill/>}
     </>}
    </ProjectToolTabs>
   </section>
  </div>
  <Drawer.Backdrop isOpen={support} onOpenChange={setSupport}><Drawer.Content placement="right"><Drawer.Dialog className="codec-support-drawer" aria-label="消息支持矩阵"><Drawer.Header><div><Drawer.Heading><BookOpen size={17}/>消息支持矩阵</Drawer.Heading><p>当前执行端的协议能力，与所选模板分别展示。</p></div><Button variant="ghost" isIconOnly aria-label="关闭消息支持矩阵" onPress={()=>setSupport(false)}><X size={16}/></Button></Drawer.Header><Drawer.Body><CodecSupport capabilities={capabilities}/></Drawer.Body></Drawer.Dialog></Drawer.Content></Drawer.Backdrop>
 </section>;
}

function CodecTemplatePicker({version,id,onChange}:{version:Edition;id:number;onChange:(id:number)=>void}){
 return <ComboBox variant="secondary" className="codec-template" value={`template:${id}`} onChange={key=>{if(key!==null)onChange(Number(String(key).slice('template:'.length)));}} defaultFilter={(text,query)=>text.toLowerCase().includes(query.trim().toLowerCase())} allowsEmptyCollection>
  <Label>消息模板</Label><ComboBox.InputGroup><Search className="codec-template-search-icon" size={14} aria-hidden="true"/><Input placeholder="搜索消息 ID / 名称" autoComplete="off" spellCheck={false} onFocus={event=>event.currentTarget.select()}/><ComboBox.Trigger aria-label="消息模板"/></ComboBox.InputGroup>
  <ComboBox.Popover className="codec-template-popover"><ListBox renderEmptyState={()=><InlineAlert status="accent" title="没有匹配的消息模板">可输入 0x0200、0704 或中文名称搜索。</InlineAlert>}>
   {(['uplink','downlink'] as const).map(direction=><ListBox.Section key={direction}><Header>{direction==='uplink'?'终端上行 · 终端 → 平台':'平台下行 · 平台 → 终端'}</Header>{codecTemplates.filter(item=>item.direction===direction).map(item=>{
    const label=`0x${item.messageId.toString(16).toUpperCase().padStart(4,'0')} ${item.title}`;
    return <ListBox.Item key={item.messageId} id={`template:${item.messageId}`} data-value={item.messageId} textValue={label} isDisabled={!item.versions.includes(version)}><span className="codec-template-option"><span>{label}</span>{item.versions.length<3&&<Chip size="sm" variant="soft">{item.versions.join(' / ')}</Chip>}</span><ListBox.ItemIndicator/></ListBox.Item>;
   })}</ListBox.Section>)}
  </ListBox></ComboBox.Popover>
 </ComboBox>;
}

function CodecTrace({inspection,selected,frame,view,onSelect,onFrame,onView}:{inspection:CodecInspection;selected?:TraceField;frame:number;view:string;onSelect:(field:TraceField|undefined)=>void;onFrame:(frame:number)=>void;onView:(view:string)=>void}){
 const byteRoot=useRef<HTMLDivElement>(null),fieldRoot=useRef<HTMLDivElement>(null);
 const currentHex=view==='reassembled'?inspection.bodyHex:view==='unescaped'?inspection.unescapedFrames[frame]:inspection.frames[frame];
 const bytes=currentHex?.match(/../g)??[],wireMap:{start:number;end:number}[]=[],wire=inspection.frames[frame]?.match(/../g)??[];
 for(let index=1;index<wire.length-1;index++){const start=index;if(wire[index]==='7D')index++;wireMap.push({start,end:index+1});}
 const contains=(field:TraceField,index:number)=>view==='reassembled'?field.span.view==='reassembled'&&index>=field.span.range.start&&index<field.span.range.end:field.wireRanges.some(mapping=>mapping.frame===frame&&(view==='wire'?index>=mapping.range.start&&index<mapping.range.end:(wireMap[index]?.start??-1)>=mapping.range.start&&(wireMap[index]?.start??-1)<mapping.range.end));
 useLayoutEffect(()=>{
  for(const [element,selector] of [[byteRoot.current,'.highlight'],[fieldRoot.current,'.active']] as const){if(!element)continue;const target=element.querySelector<HTMLElement>(selector);if(!target)continue;const outer=element.getBoundingClientRect(),inner=target.getBoundingClientRect();if(inner.top<outer.top)element.scrollTop-=outer.top-inner.top;else if(inner.bottom>outer.bottom)element.scrollTop+=inner.bottom-outer.bottom;}
 },[selected,frame,view]);
 return <div className="codec-trace">
  <div className="codec-byte-inspector"><div className="codec-byte-toolbar"><Binary size={14}/><Select variant="secondary" aria-label="字节视图" value={view} onValueChange={onView}><SelectOption value="wire">原始帧 · Wire</SelectOption><SelectOption value="unescaped">转义还原 · Unescaped</SelectOption><SelectOption value="reassembled">重组消息体 · Reassembled</SelectOption></Select>{inspection.frames.length>1&&<Select variant="secondary" aria-label="子包" value={frame} disabled={view==='reassembled'} onValueChange={value=>onFrame(Number(value))}>{inspection.frames.map((_,index)=><SelectOption key={index} value={index}>帧 / 子包 {index+1}</SelectOption>)}</Select>}</div>
   <div ref={byteRoot} className="hex-grid codec-hex-grid" role="group" aria-label="字节映射"><div className="codec-byte-columns" aria-hidden="true"><span>偏移</span>{Array.from({length:8},(_,i)=><span key={i}>{i.toString(16).padStart(2,'0').toUpperCase()}</span>)}</div>{Array.from({length:Math.ceil(bytes.length/8)},(_,row)=><div key={row} className="codec-byte-row"><code aria-hidden="true">{(row*8).toString(16).toUpperCase().padStart(4,'0')}</code>{bytes.slice(row*8,row*8+8).map((byte,column)=>{const index=row*8+column,highlight=Boolean(selected&&contains(selected,index));return <Button key={index} variant={highlight?'secondary':'ghost'} tone={highlight?'accent':byte==='7E'?'warning':undefined} size="sm" isIconOnly className={`hex-byte${byte==='7E'?' boundary':''}${highlight?' highlight':''}`} aria-label={`字节 ${index}: ${byte}`} aria-pressed={highlight} title={`偏移 ${index}`} onPress={()=>{const matches=inspection.fields.filter(field=>contains(field,index));onSelect(matches.sort((a,b)=>(a.span.range.end-a.span.range.start)-(b.span.range.end-b.span.range.start))[0]);}}>{byte}</Button>;})}</div>)}</div>
  </div>
  <div className="codec-field-inspector"><header><strong><Layers size={14}/>字段映射</strong><span>{inspection.fields.length} 个字段 · 点击与字节互相定位</span></header><div ref={fieldRoot} className="field-list">{inspection.fields.map((field,index)=><Button key={index} variant={selected?.path===field.path?'secondary':'ghost'} tone={selected?.path===field.path?'accent':undefined} className={`field-row${selected?.path===field.path?' active':''}`} onPress={()=>onSelect(field)}><span className="field-path">{field.path}</span><span className="field-value"><span title={JSON.stringify(field.value)}>{JSON.stringify(field.value)}</span><code>[{field.span.range.start}, {field.span.range.end})</code></span></Button>)}</div></div>
  <footer className="hex-caption">{selected?<><span><ArrowRight size={12}/><code>{selected.path}</code></span><code>{selected.rawHex}</code></>:'选择字段或字节，查看原始范围映射。'}</footer>
 </div>;
}
function CodecSupport({capabilities}:{capabilities?:Capabilities}){
 if(!capabilities)return <InlineAlert status="accent" title="等待执行端能力">连接执行端后加载实际支持的消息和版本。</InlineAlert>;
 return <><Table variant="primary" className="wb-table"><Table.ScrollContainer><Table.Content aria-label="消息支持矩阵"><Table.Header><Table.Column id="id" isRowHeader>消息 ID</Table.Column><Table.Column id="name">公共消息</Table.Column><Table.Column id="2011">2011</Table.Column><Table.Column id="2013">2013</Table.Column><Table.Column id="2019">2019</Table.Column></Table.Header><Table.Body>{capabilities.messages.map(item=><Table.Row key={item.messageId}><Table.Cell><code className="codec-message-id">0x{item.messageId.toString(16).toUpperCase().padStart(4,'0')}</code></Table.Cell><Table.Cell>{codecTemplate(item.messageId)?.title??item.name}</Table.Cell>{(['2011','2013','2019'] as const).map(edition=><Table.Cell key={edition}><Chip size="sm" variant="soft" color={item.versions.includes(edition)?'success':'default'}>{item.versions.includes(edition)?'支持':'—'}</Chip></Table.Cell>)}</Table.Row>)}</Table.Body></Table.Content></Table.ScrollContainer></Table><p className="hint">2011 / 2013 的消息头无法可靠区分，解码时请显式选择协议版本。</p></>;
}

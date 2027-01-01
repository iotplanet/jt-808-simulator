import type {Cursor} from './hex-grid';
import {DiagnosticDetails} from './diagnostic-details';
import {useWorkbenchTranslation} from './localization-react';
import {formatNumber,translate as t} from './localization.ts';
import {useEffect,useLayoutEffect,useRef,useState,type CSSProperties} from 'react';
import {Chip} from '@heroui/react/chip';
import {ComboBox} from '@heroui/react/combo-box';
import {Header} from '@heroui/react/header';
import {ListBox} from '@heroui/react/list-box';
import {Popover} from '@heroui/react/popover';
import {Radio} from '@heroui/react/radio';
import {RadioGroup} from '@heroui/react/radio-group';
import {ToggleButton} from '@heroui/react/toggle-button';
import {ToggleButtonGroup} from '@heroui/react/toggle-button-group';
import {ArrowDownLeft,ArrowUpRight,Braces,Check,Info,ScanLine,Search} from 'lucide-react';
import type {Capabilities,CodecInspection,CodecMessage,Edition,HostAdapter,TraceField} from './contracts';
import {Button,Input,Label} from './ui';
import {JsonEditor,JsonView,type Perform} from './components';
import {CodeEditor} from './code-editor';
import {EditorPaneResize} from './editor-pane-resize';
import {InlineAlert} from './inline-alert';
import {ProjectToolTabs} from './project-tool-tabs';
import {useViewState} from './view-state';
import {codecTemplate,codecTemplates,createCodecTemplate} from './codec-templates';

import {CodecSupportButton,CodecTrace,resultTools,type ResultTool} from './codec-inspection';

export function CodecWorkspace({adapter,capabilities,perform,busy}:{adapter:HostAdapter;capabilities?:Capabilities;perform:Perform;busy:boolean}){
 useWorkbenchTranslation();
 const [version,setVersion]=useViewState<Edition>('version','2019'),[id,setId]=useViewState('messageId',0x0200);
 const [structured,setStructured]=useViewState('structured',JSON.stringify(createCodecTemplate('2019',0x0200),null,2)),[hex,setHex]=useViewState('hex',''),[inputTab,setInputTab]=useViewState('inputTab','structured');
 const [inspection,setInspection]=useViewState<CodecInspection|undefined>('inspection',undefined,'data'),[selected,setSelected]=useViewState<TraceField>('field'),[frame,setFrame]=useViewState('frame',0),[view,setView]=useViewState('byteView','wire'),[dirty,setDirty]=useViewState('dirty',true);
 const [cursor,setCursor]=useViewState<Cursor>('hex-cursor');
 const [resultTool,setResultTool]=useViewState<ResultTool>('resultTool','trace'),[area,setArea]=useViewState('area','input'),[paneWidth,setPaneWidth]=useViewState('inputWidth',460);
 const root=useRef<HTMLDivElement>(null),latest=useRef({structured,hex,version}),mounted=useRef(true);latest.current={structured,hex,version};
 const [width,setWidth]=useState(0);
 const narrow=width>0&&width<880,inputWidth=Math.min(paneWidth,Math.max(340,width-400));
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useLayoutEffect(()=>{const element=root.current;if(!element)return;setWidth(element.clientWidth);const observer=new ResizeObserver(entries=>setWidth(entries[0].contentRect.width));observer.observe(element);return()=>observer.disconnect();},[]);
 function loadTemplate(edition:Edition,messageId:number){if(!codecTemplate(messageId)?.versions.includes(edition))messageId=0x0200;setVersion(edition);setId(messageId);setStructured(JSON.stringify(createCodecTemplate(edition,messageId),null,2));setDirty(true);}
 const encode=()=>perform(async()=>{
  const result=await adapter.call('codecEncode',{message:JSON.parse(structured) as CodecMessage});if(!mounted.current)return;
  const changed=latest.current.structured!==structured||latest.current.hex!==hex||latest.current.version!==version;
  setInspection(result);if(!changed)setHex(result.frames.join('\n'));setSelected(undefined);setCursor(undefined);setFrame(0);setDirty(changed);if(narrow)setArea('result');
 });
 const decode=()=>perform(async()=>{
  const result=await adapter.call('codecDecode',{hex,version});if(!mounted.current)return;
  const changed=latest.current.structured!==structured||latest.current.hex!==hex||latest.current.version!==version;
  setInspection(result);if(result.body&&!changed)setStructured(JSON.stringify({header:result.header,body:result.body,maxBodyBytesPerFrame:1023},null,2));setSelected(undefined);setCursor(undefined);setFrame(0);setDirty(changed);if(narrow)setArea('result');
 });
 return <section className={`codec-workspace${narrow?' is-narrow':''}`} aria-label={t('codec:workspace')}>
  <header className="codec-heading"><div className="codec-heading-title"><Braces size={20}/><div><h2>{t('codec:title')}</h2><p>{t('codec:subtitle')}</p></div></div><div className="codec-heading-actions"><Chip size="sm" variant="soft" color="accent">{t('codec:offline')}</Chip><CodecSupportButton capabilities={capabilities}/></div></header>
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
      {resultTool==='trace'?<CodecTrace cursor={cursor} setCursor={setCursor} {...{inspection,selected,frame,view}} onSelect={field=>{setSelected(field);if(field?.wireRanges[0]&&!field.wireRanges.some(m=>m.frame===frame))setFrame(field.wireRanges[0].frame);}} onFrame={setFrame} onView={setView}/>:resultTool==='message'?<JsonView stateId="workspace-codec:jsonview:3" label={t('codec:message')} value={{header:inspection.header,body:inspection.body}} fill/>:<CodeEditor stateId="workspace-codec:codeeditor:4" label={t('codec:rawFrames')} language="hex" readOnly value={inspection.frames.join('\n')} fill/>}
     </>}
    </ProjectToolTabs>
   </section>
  </div>
 </section>;
}

export function CodecTemplatePicker({version,id,onChange}:{version:Edition;id:number;onChange:(id:number)=>void}){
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

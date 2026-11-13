import {useId} from 'react';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {TextField} from '@heroui/react/textfield';
import {NumberField} from '@heroui/react/number-field';
import {RadioGroup} from '@heroui/react/radio-group';
import {Radio} from '@heroui/react/radio';
import {FieldError} from '@heroui/react/field-error';
import {ArrowRight,Calculator,Hash,Users} from 'lucide-react';
import {Button,Input,Label} from './ui';
import {FieldHelpLabel} from './field-help';
import {inspectGroupRange} from './project-terminal-range';
import type {GroupConfig} from './contracts';
import './project-group-basics.css';

export function ProjectGroupBasics({group,label,onChange}:{group:GroupConfig;label:string;onChange:(patch:Partial<GroupConfig>)=>void}){
 const id=useId();
 const range=inspectGroupRange(group),invalid=Object.keys(range.errors).length>0;
 const phoneWidth=group.version==='2019'?20:12;
 return <Card className="project-group-basics" role="region" aria-label={`${label}基础信息与号段`}>
  <Card.Header className="group-basics-heading"><div><Card.Title><Users size={16}/>基础信息与号段</Card.Title><Card.Description>从起始号码连续分配，每个终端使用一个独立号码。</Card.Description></div><Chip size="sm" variant="soft" color={invalid?'warning':'accent'}>{invalid?'请检查号段':`JT/T 808 · ${group.version}`}</Chip></Card.Header>
  <Card.Content className="group-basics-content">
   <div className="group-basics-identity">
    <TextField fullWidth variant="secondary" className="group-basics-field" id={`${id}-name`} aria-label={`${label} 名称`} value={group.name??''} onChange={name=>onChange({name})}><FieldHelpLabel label="分组名称" standalone htmlFor={`${id}-name`}><p>用于区分项目中的终端组。填写的名称不能为空白，且应在项目内保持唯一。</p></FieldHelpLabel><Input placeholder="例如：2019 TCP"/></TextField>
    <RadioGroup variant="secondary" className="group-basics-field" orientation="horizontal" aria-label={`${label} 协议版本`} value={group.version} onChange={version=>onChange({version:version as GroupConfig['version']})}><FieldHelpLabel label="协议版本" standalone><p>2011 / 2013 的号码最多 12 位，2019 最多 20 位；不足位数编码时补零。</p><p>2011 / 2013 使用相同报文头，需要显式指定版本。切换版本不会自动截断已有号码。</p></FieldHelpLabel><div className="group-basics-options">{['2011','2013','2019'].map(version=><Radio key={version} value={version}><Radio.Content><Radio.Control><Radio.Indicator/></Radio.Control><Label>{version}</Label></Radio.Content></Radio>)}</div></RadioGroup>
    <NumberField fullWidth variant="secondary" className="group-basics-field" id={`${id}-count`} aria-label={`${label} 数量`} value={group.count||NaN} minValue={1} maxValue={4294967295} step={1} formatOptions={{useGrouping:false,maximumFractionDigits:0}} isInvalid={Boolean(range.errors.count)} onChange={count=>onChange({count:Number.isNaN(count)?0:count})}><FieldHelpLabel label="终端数量" standalone htmlFor={`${id}-count`}><p>实际创建的终端数。号段包含起止两端，数量不得超过“结束号码 − 起始号码 + 1”。</p><p>允许只使用号段中的一部分号码；修改数量不会自动改写号段。</p></FieldHelpLabel><NumberField.Group><NumberField.DecrementButton aria-label={`减少${label}数量`}/><NumberField.Input/><NumberField.IncrementButton aria-label={`增加${label}数量`}/></NumberField.Group>{range.errors.count&&<FieldError>{range.errors.count}</FieldError>}</NumberField>
   </div>
   <div className="group-basics-range">{(['start','end'] as const).map(key=><TextField key={key} id={`${id}-${key}`} aria-label={`${label} ${key==='start'?'起始号码':'结束号码'}`} fullWidth variant="secondary" className="group-basics-field" value={group.range[key]} onChange={value=>onChange({range:{...group.range,[key]:value}})} isInvalid={Boolean(range.errors[key])}><FieldHelpLabel label={key==='start'?'起始号码':'结束号码'} standalone htmlFor={`${id}-${key}`}><p>{key==='start'?'从这个号码开始依次分配，不会随机跳号。':'号段的允许上限，包含此号码；实际分配数量由“终端数量”决定。'}</p><p>请输入最多 {phoneWidth} 位数字，前导零会原样保留。号码按十进制字符串处理。</p></FieldHelpLabel><Input className="mono" inputMode="numeric" autoComplete="off" spellCheck={false}/>{range.errors[key]&&<FieldError>{range.errors[key]}</FieldError>}</TextField>)}</div>
  </Card.Content>
  <Card.Footer className="group-basics-summary"><div className="group-basics-range-state"><Hash size={14} aria-hidden="true"/><span>号段容量</span><Chip size="sm" variant="soft" color={range.errors.count?'warning':range.capacity!==undefined?'success':'default'}>{range.capacity===undefined?'待填写有效号段':`${range.capacity} 个`}</Chip><span>含起止号码</span></div>{range.suggestedEnd&&range.suggestedEnd!==group.range.end&&<Button variant="secondary" tone="accent" onPress={()=>onChange({range:{...group.range,end:range.suggestedEnd!}})}><Calculator size={14}/>按数量计算结束号码</Button>}{!invalid&&range.allocatedEnd&&<div className="group-basics-allocation"><span>实际分配</span><code>{group.range.start}</code><ArrowRight size={12} aria-hidden="true"/><code>{range.allocatedEnd}</code><span>共 {group.count} 个</span></div>}</Card.Footer>
 </Card>;
}

import {InlineAlert} from './inline-alert';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {TextField} from '@heroui/react/textfield';
import {InputGroup} from '@heroui/react/input-group';
import {Description} from '@heroui/react/description';
import {FieldError} from '@heroui/react/field-error';
import {Activity,Database,History,Info,ScanSearch} from 'lucide-react';
import {Label} from './ui';
import {UnitSuffix} from './unit-suffix';
import {FieldHelp} from './field-help';
import type {ProjectDraft} from './project-state';
import type {RetentionPolicy} from './contracts';
import {parseQuantity,readQuantity,retentionEditorKey,retentionFields,type QuantityDraft} from './retention-input';
import './project-retention-settings.css';

const retentionHelp:Record<keyof RetentionPolicy,{meaning:string;note:string}>={
 recentSeconds:{meaning:'收发报文可回查的时间范围。例如 1 d 表示保留最近一天的报文。',note:'至少 1 秒。时间与报文容量共同限制保留范围，容量先满时可能查不到完整一天。增大时间不会找回已清理的数据，也不会改变当前运行的累计收发计数。'},
 recentBytes:{meaning:'每个运行段的报文存储容量上限。例如 256 MiB 约为 268,435,456 字节。',note:'至少 1 字节；这是容量上限，不会提前占满。达到预算会清理较旧报文，实际保留还受宿主总存储预算限制。报文越密集，相同容量可覆盖的时间越短。'},
 anomalyBeforeSeconds:{meaning:'异常发生时，向前回看并保留的报文窗口。例如 30 s 用于查看异常前 30 秒内已采集的报文。',note:'可设为 0，表示不额外向前延伸。只能保留当时仍在缓存中的数据；窗口增大后，实际证据仍受缓存与容量限制。'},
 anomalyAfterSeconds:{meaning:'异常触发后，继续收集相关报文的时间窗口。例如 30 s 用于观察异常后 30 秒内的交互。',note:'可设为 0，表示不额外向后延伸。后文要等待该窗口内的数据到来；窗口越长，证据收集持续越久，内容也受容量限制。'},
 anomalyBytes:{meaning:'异常证据独立于近期报文的保留预算。普通报文过期后，仍可能在异常上下文中找到对应证据。',note:'至少 1 字节。当前异常采集内存最多 8 MiB，每个运行段的异常文件预算最多 64 MiB，设得更大也受这些上限约束。窗口过大或异常过密时，证据可能被截断或清理。'},
 metricBucketSeconds:{meaning:'把收发、失败等统计归入多长的时间段。例如 1 m 表示按一分钟汇总一桶数据。',note:'至少 1 秒。间隔越短，历史粒度越细、记录越多；它不改变心跳或位置上报频率。实际精度还受采样频率限制，较旧指标会合并为更粗粒度。'},
 metricRetentionSeconds:{meaning:'指标历史可保留的时间范围，供趋势和活动热度查询。例如 30 d 表示保留近 30 天内的指标。',note:'至少 1 秒。只控制统计数据，不等于保留同样时长的原始报文。旧指标可能降采样；历史运行被删除或宿主预算不足时也可能提前清理，延长时间不会补回旧数据。'},
 historyRuns:{meaning:'本项目保留的最近运行段数量。每次启动、宿主恢复产生的新运行段都分别计数，不是终端数量。',note:'至少保留 1 次。保存后按最新上限参与历史清理，活动运行及仍需恢复的运行段受保护。旧运行的报告、报文、异常证据和指标可能一并移除；调大上限不能恢复已删除记录。'},
};

export function ProjectRetentionSettings({draft,onChange}:{draft:ProjectDraft;onChange:(draft:ProjectDraft)=>void}){
 const field=(key:keyof RetentionPolicy,hint:string)=>{
  const definition=retentionFields[key],editorKey=retentionEditorKey(key),value=readQuantity(draft.config.retention[key],draft.editorText?.[editorKey],definition),error=draft.editorErrors?.[editorKey];
  const edit=(value:QuantityDraft)=>{
   const parsed=parseQuantity(value,definition),errors={...draft.editorErrors};
   if(parsed.error)errors[editorKey]=parsed.error;else delete errors[editorKey];
   onChange({...draft,editorText:{...draft.editorText,[editorKey]:JSON.stringify(value)},editorErrors:errors,config:parsed.value===undefined?draft.config:{...draft.config,retention:{...draft.config.retention,[key]:parsed.value}}});
  };
  return <TextField fullWidth variant="secondary" className="retention-field" value={value.amount} onChange={amount=>edit({...value,amount})} isInvalid={Boolean(error)}>
   <div className="retention-field-label"><Label>{definition.label}</Label><FieldHelp label={definition.label}><p>{retentionHelp[key].meaning}</p><p>{retentionHelp[key].note}</p></FieldHelp></div><InputGroup fullWidth><InputGroup.Input inputMode="decimal" maxLength={128}/><InputGroup.Suffix>{definition.units.length>1?<UnitSuffix label={definition.label} unit={value.unit} units={definition.units} onChange={unit=>edit({...value,unit})}/>:<span>{value.unit}</span>}</InputGroup.Suffix></InputGroup>
   <Description className="retention-field-help">{hint}</Description>{error&&<FieldError className="retention-field-error">{error}</FieldError>}
  </TextField>;
 };
 return <section className="project-retention-settings" aria-label="观测保留设置">
  <div className="project-settings-intro"><span className="project-settings-description">设置本项目的报文、异常证据与历史记录保留范围。</span><Chip size="sm" variant="soft">项目级配置</Chip></div>
  <div className="retention-settings-grid">
   <Card variant="default" className="retention-card" role="region" aria-label="近期报文">
    <Card.Header className="retention-card-heading"><div><Card.Title><Database size={17}/>近期报文</Card.Title><Card.Description>决定收发报文能回查多久、保留多少数据。</Card.Description></div><Chip size="sm" variant="soft" color="accent">时间＋容量</Chip></Card.Header>
    <Card.Content className="retention-fields">{field('recentSeconds','超过保留时间的旧报文会被清理。')}{field('recentBytes','每个运行段的报文容量上限；1 MiB = 1,048,576 字节。')}</Card.Content>
    <Card.Footer className="retention-card-note"><Info size={14}/><span>时间或容量达到边界时清理较旧报文。清理记录不会将当前运行的累计收发计数清零。</span></Card.Footer>
   </Card>
   <Card variant="default" className="retention-card retention-card-anomaly" role="region" aria-label="异常上下文">
    <Card.Header className="retention-card-heading"><div><Card.Title><ScanSearch size={17}/>异常上下文</Card.Title><Card.Description>围绕异常时刻，保留前后报文供定位问题。</Card.Description></div><Chip size="sm" variant="soft" color="warning">异常取证</Chip></Card.Header>
    <Card.Content className="retention-fields">{field('anomalyBeforeSeconds','异常发生前向前回看的时间窗口。')}{field('anomalyAfterSeconds','异常发生后继续采集的时间窗口。')}{field('anomalyBytes','异常证据的保留预算，与近期报文分别控制。')}</Card.Content>
    <Card.Footer className="retention-card-note"><Info size={14}/><span>前、后窗口允许设为 0，表示不额外延伸该侧时间窗口。</span></Card.Footer>
   </Card>
   <Card variant="default" className="retention-card retention-card-history" role="region" aria-label="指标与运行历史">
    <Card.Header className="retention-card-heading"><div><Card.Title><Activity size={17}/>指标与运行历史</Card.Title><Card.Description>平衡统计精度、历史跨度和存储量。</Card.Description></div><Chip size="sm" variant="soft" color="success">历史查询</Chip></Card.Header>
    <Card.Content className="retention-history-layout">
     <section className="retention-fields" aria-label="指标历史配置"><h4><Activity size={14}/>指标历史</h4>{field('metricBucketSeconds','每个统计桶覆盖的时间；间隔越短，历史粒度越细、记录越多。')}{field('metricRetentionSeconds','保留该时间范围内的指标桶，用于查看指标趋势与活动热度。')}</section>
     <section className="retention-fields retention-run-history" aria-label="运行历史配置"><h4><History size={14}/>运行历史</h4>{field('historyRuns','本项目保留的最近运行段数，包含恢复后产生的新运行段。')}<p className="retention-history-note">保存后按最新配置参与历史清理。活动运行和仍需恢复的运行段受保护；旧运行清理时，其报告、报文、异常证据和指标也可能一并移除。</p></section>
    </Card.Content>
   </Card>
  </div>
  <InlineAlert status="accent" className="retention-policy-note" title="保留策略在下次运行时生效">报文、异常与指标策略在下次运行时生效，已有运行继续使用接受时的快照。实际保留范围还受宿主的缓存与存储总预算限制；容量是上限，不会提前占满。</InlineAlert>
 </section>;
}

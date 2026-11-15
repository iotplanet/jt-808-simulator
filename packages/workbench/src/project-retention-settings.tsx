import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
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
 recentSeconds:{get meaning(){return t('projects:retention.ageMeaning');},get note(){return t('projects:retention.ageNote');}},
 recentBytes:{get meaning(){return t('projects:retention.capacityMeaning');},get note(){return t('projects:retention.capacityNote');}},
 anomalyBeforeSeconds:{get meaning(){return t('projects:retention.beforeMeaning');},get note(){return t('projects:retention.beforeNote');}},
 anomalyAfterSeconds:{get meaning(){return t('projects:retention.afterMeaning');},get note(){return t('projects:retention.afterNote');}},
 anomalyBytes:{get meaning(){return t('projects:retention.evidenceMeaning');},get note(){return t('projects:retention.evidenceNote');}},
 metricBucketSeconds:{get meaning(){return t('projects:retention.bucketMeaning');},get note(){return t('projects:retention.bucketNote');}},
 metricRetentionSeconds:{get meaning(){return t('projects:retention.metricsMeaning');},get note(){return t('projects:retention.metricsNote');}},
 historyRuns:{get meaning(){return t('projects:retention.runsMeaning');},get note(){return t('projects:retention.runsNote');}},
};

export function ProjectRetentionSettings({draft,onChange}:{draft:ProjectDraft;onChange:(draft:ProjectDraft)=>void}){
 useWorkbenchTranslation();
 const field=(key:keyof RetentionPolicy,hint:string)=>{
  const definition=retentionFields[key],editorKey=retentionEditorKey(key),value=readQuantity(draft.config.retention[key],draft.editorText?.[editorKey],definition),error=draft.editorErrors?.[editorKey]?parseQuantity(value,definition).error:undefined;
  const edit=(value:QuantityDraft)=>{
   const parsed=parseQuantity(value,definition),errors={...draft.editorErrors};
   if(parsed.error)errors[editorKey]=parsed.error;else delete errors[editorKey];
   onChange({...draft,editorText:{...draft.editorText,[editorKey]:JSON.stringify(value)},editorErrors:errors,config:parsed.value===undefined?draft.config:{...draft.config,retention:{...draft.config.retention,[key]:parsed.value}}});
  };
  return <TextField fullWidth variant="secondary" className="retention-field" value={value.amount} onChange={amount=>edit({...value,amount})} isInvalid={Boolean(error)}>
   <div className="retention-field-label"><Label>{definition.label}</Label><FieldHelp label={definition.label}><p>{retentionHelp[key].meaning}</p><p>{retentionHelp[key].note}</p></FieldHelp></div><InputGroup fullWidth><InputGroup.Input inputMode="decimal" maxLength={128}/><InputGroup.Suffix>{definition.units.length>1?<UnitSuffix label={definition.label} unit={value.unit} units={definition.units} onChange={unit=>edit({...value,unit})}/>:<span>{definition.units.find(unit=>unit.value===value.unit)?.label}</span>}</InputGroup.Suffix></InputGroup>
   <Description className="retention-field-help">{hint}</Description>{error&&<FieldError className="retention-field-error">{error}</FieldError>}
  </TextField>;
 };
 return <section className="project-retention-settings" aria-label={t('projects:retention.settings')}>
  <div className="project-settings-intro"><span className="project-settings-description">{t('projects:retention.intro')}</span><Chip size="sm" variant="soft">{t('projects:execution.projectScope')}</Chip></div>
  <div className="retention-settings-grid">
   <Card variant="default" className="retention-card" role="region" aria-label={t('projects:retention.recent')}>
    <Card.Header className="retention-card-heading"><div><Card.Title><Database size={17}/>{t('projects:retention.recent')}</Card.Title><Card.Description>{t('projects:retention.recentDescription')}</Card.Description></div><Chip size="sm" variant="soft" color="accent">{t('projects:retention.timeCapacity')}</Chip></Card.Header>
    <Card.Content className="retention-fields">{field('recentSeconds',t('projects:retention.ageHint'))}{field('recentBytes',t('projects:retention.capacityHint'))}</Card.Content>
    <Card.Footer className="retention-card-note"><Info size={14}/><span>{t('projects:retention.cleanupNote')}</span></Card.Footer>
   </Card>
   <Card variant="default" className="retention-card retention-card-anomaly" role="region" aria-label={t('projects:retention.anomaly')}>
    <Card.Header className="retention-card-heading"><div><Card.Title><ScanSearch size={17}/>{t('projects:retention.anomaly')}</Card.Title><Card.Description>{t('projects:retention.anomalyDescription')}</Card.Description></div><Chip size="sm" variant="soft" color="warning">{t('projects:retention.evidence')}</Chip></Card.Header>
    <Card.Content className="retention-fields">{field('anomalyBeforeSeconds',t('projects:retention.beforeHint'))}{field('anomalyAfterSeconds',t('projects:retention.afterHint'))}{field('anomalyBytes',t('projects:retention.evidenceHint'))}</Card.Content>
    <Card.Footer className="retention-card-note"><Info size={14}/><span>{t('projects:retention.zeroWindow')}</span></Card.Footer>
   </Card>
   <Card variant="default" className="retention-card retention-card-history" role="region" aria-label={t('projects:retention.history')}>
    <Card.Header className="retention-card-heading"><div><Card.Title><Activity size={17}/>{t('projects:retention.history')}</Card.Title><Card.Description>{t('projects:retention.historyDescription')}</Card.Description></div><Chip size="sm" variant="soft" color="success">{t('projects:retention.queryHistory')}</Chip></Card.Header>
    <Card.Content className="retention-history-layout">
     <section className="retention-fields" aria-label={t('projects:retention.metricsConfig')}><h4><Activity size={14}/>{t('projects:retention.metrics')}</h4>{field('metricBucketSeconds',t('projects:retention.bucketHint'))}{field('metricRetentionSeconds',t('projects:retention.metricsHint'))}</section>
     <section className="retention-fields retention-run-history" aria-label={t('projects:retention.runConfig')}><h4><History size={14}/>{t('projects:retention.runHistory')}</h4>{field('historyRuns',t('projects:retention.runsHint'))}<p className="retention-history-note">{t('projects:retention.historyNote')}</p></section>
    </Card.Content>
   </Card>
  </div>
  <InlineAlert status="accent" className="retention-policy-note" title={t('projects:retention.nextRun')}>{t('projects:retention.nextRunNote')}</InlineAlert>
 </section>;
}

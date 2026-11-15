import {useWorkbenchTranslation} from './localization-react';
import {translate as t} from './localization.ts';
import {Alert} from '@heroui/react/alert';
import {Card} from '@heroui/react/card';
import {Chip} from '@heroui/react/chip';
import {Table} from '@heroui/react/table';
import {ArrowUpRight,BookOpen,Box,CornerDownRight,FileJson,FolderOpen,Layers3,Link2,LockKeyhole,MapPin,RadioTower,RefreshCw,Save,Settings2,TriangleAlert} from 'lucide-react';
import {Button} from './ui';
import type {ProjectConfig} from './contracts';
import {builtinScenarios,resolveScenario,scenarioChoices} from './scenario-catalog';
import {bindingFor} from './shared-resource-state';
import './project-scene-help.css';

export interface ProjectSceneReference {
 name:string;reference:string;inherited:boolean;kind:'common'|'group'|'recovery';
}

export function ProjectSceneReferences({config,references,onSelect}:{config:ProjectConfig;references:ProjectSceneReference[];onSelect:(path:string)=>void}){
 useWorkbenchTranslation();
 const choices=scenarioChoices(config.resources);
 return <div className="project-scene-help project-scene-references">
  <div className="scene-help-heading"><div><h3><Link2 size={17}/>{t('scenarios:references.title')}</h3><p>{t('scenarios:references.intro')}</p></div><Chip size="sm" variant="soft">{t('scenarios:references.draft')}</Chip></div>
  <Table variant="primary" className="wb-table scene-reference-table"><Table.ScrollContainer><Table.Content aria-label={t('scenarios:references.references')}><Table.Header><Table.Column isRowHeader>{t('scenarios:references.location')}</Table.Column><Table.Column>{t('scenarios:references.references')}</Table.Column><Table.Column>{t('scenarios:references.origin')}</Table.Column></Table.Header><Table.Body>{references.map((row,index)=>{
   const scene=resolveScenario(row.reference,choices),binding=bindingFor(config,{type:'scenario',path:row.reference}),hasResource=Object.hasOwn(config.resources,row.reference);
   const LocationIcon=row.kind==='common'?Settings2:row.kind==='recovery'?RefreshCw:Layers3;
   return <Table.Row key={`${row.kind}-${index}`}><Table.Cell><span className="scene-reference-location"><LocationIcon size={15} aria-hidden="true"/>{row.name}</span></Table.Cell><Table.Cell><div className="table-cell-stack scene-reference-resource">
    {scene.source!=='missing'&&!scene.issue&&<strong>{binding?.name??scene.title}</strong>}
    {hasResource?<Button variant="secondary" tone="accent" className="scene-reference-link" aria-label={row.reference} title={binding?t('scenarios:references.viewReadonly'):t('scenarios:references.edit')} onPress={()=>onSelect(row.reference)}><FileJson size={13} aria-hidden="true"/><code>{row.reference}</code><ArrowUpRight size={13} aria-hidden="true"/></Button>:row.reference?<code className="scene-help-code">{row.reference}</code>:<span className="scene-reference-empty">{t('scenarios:summary.unset')}</span>}
   </div></Table.Cell><Table.Cell><div className="table-cell-stack"><div className="scene-reference-tags">
    {binding?<Chip size="sm" variant="soft" color="warning"><LockKeyhole size={12} aria-hidden="true"/><Chip.Label>{t('scenarios:references.pinned',{revision:binding.revision})}</Chip.Label></Chip>:scene.source==='project'?<Chip size="sm" variant="soft" color="accent"><FileJson size={12} aria-hidden="true"/><Chip.Label>{t('scenarios:references.project')}</Chip.Label></Chip>:scene.source==='builtin'?<Chip size="sm" variant="soft" color="success"><Box size={12} aria-hidden="true"/><Chip.Label>{t('scenarios:picker.builtin')}</Chip.Label></Chip>:null}
    {scene.issue&&<Chip size="sm" variant="soft" color={row.reference?'danger':'warning'}><TriangleAlert size={12} aria-hidden="true"/><Chip.Label>{!row.reference?t('scenarios:summary.unset'):scene.source==='missing'?t('scenarios:references.missing'):t('scenarios:workspace.invalid')}</Chip.Label></Chip>}
    {row.inherited?<Chip size="sm" variant="soft"><CornerDownRight size={12} aria-hidden="true"/><Chip.Label>{t('scenarios:references.inherited')}</Chip.Label></Chip>:row.kind==='group'?<Chip size="sm" variant="soft" color="accent">{t('scenarios:references.override')}</Chip>:null}
   </div>{scene.issue&&<small className="scene-reference-issue" data-unset={!row.reference}>{scene.issue}</small>}</div></Table.Cell></Table.Row>;
  })}</Table.Body></Table.Content></Table.ScrollContainer></Table>
 </div>;
}

const builtinPresentation=[{Icon:MapPin,tone:'accent'},{Icon:Layers3,tone:'success'},{Icon:RadioTower,tone:'warning'}] as const;

export function ProjectSceneRules({onGuide}:{onGuide:()=>void}){
 useWorkbenchTranslation();
 return <div className="project-scene-help project-scene-rules">
  <section className="scene-help-section" aria-label={t('scenarios:rules.builtin')}>
   <div className="scene-help-heading"><div><h3><Box size={17}/>{t('scenarios:picker.builtin')}</h3><p>{t('scenarios:rules.builtinNote')}</p></div><Button variant="secondary" tone="accent" onPress={onGuide}><BookOpen size={14}/>{t('scenarios:check.guide')}</Button></div>
   <div className="scene-help-grid">{builtinScenarios.map((scene,index)=>{const {Icon,tone}=builtinPresentation[index]??builtinPresentation[0];return <Card key={scene.reference} className="scene-help-card" data-tone={tone}><Card.Header><span className="scene-help-icon"><Icon size={19} aria-hidden="true"/></span><Card.Title>{scene.title}</Card.Title></Card.Header><Card.Content><p>{scene.description}</p><code className="scene-help-code">{scene.reference}</code></Card.Content><Card.Footer><span>{t('scenarios:authoring.versions')}</span>{scene.versions!.map(version=><Chip key={version} size="sm" variant="soft" color={tone}>{version}</Chip>)}</Card.Footer></Card>;})}</div>
   <Alert status="warning" className="scene-help-compatibility"><Alert.Indicator/><Alert.Content><Alert.Title>{t('scenarios:rules.legacyTitle')}</Alert.Title><Alert.Description>{t('scenarios:rules.legacyNote')}</Alert.Description></Alert.Content></Alert>
  </section>
  <section className="scene-help-section" aria-label={t('scenarios:rules.title')}>
   <div className="scene-help-heading"><div><h3><BookOpen size={17}/>{t('scenarios:workspace.usage')}</h3><p>{t('scenarios:rules.intro')}</p></div></div>
   <div className="scene-help-grid">
    <Card className="scene-help-card" data-tone="accent"><Card.Header><Card.Title><FolderOpen size={16}/>{t('scenarios:references.project')}</Card.Title><Chip size="sm" variant="soft" color="accent">{t('scenarios:rules.createAssign')}</Chip></Card.Header><Card.Content><p>{t('scenarios:rules.projectNote')}</p><p>{t('scenarios:rules.pathNote')}</p></Card.Content></Card>
    <Card className="scene-help-card" data-tone="warning"><Card.Header><Card.Title><RefreshCw size={16}/>{t('scenarios:rules.recovery')}</Card.Title><Chip size="sm" variant="soft" color="warning">{t('scenarios:rules.independent')}</Chip></Card.Header><Card.Content><p>{t('scenarios:rules.recoveryNote')}</p><p>{t('scenarios:rules.noReplay')}</p></Card.Content></Card>
    <Card className="scene-help-card" data-tone="success"><Card.Header><Card.Title><Save size={16}/>{t('scenarios:rules.save')}</Card.Title><Chip size="sm" variant="soft" color="success">{t('scenarios:rules.withProject')}</Chip></Card.Header><Card.Content><p>{t('scenarios:rules.saveNote')}</p><p>{t('scenarios:rules.activeNote')}</p></Card.Content></Card>
   </div>
  </section>
 </div>;
}

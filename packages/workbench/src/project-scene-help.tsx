import {useMemo} from 'react';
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
 const choices=useMemo(()=>scenarioChoices(config.resources),[config.resources]);
 return <div className="project-scene-help project-scene-references">
  <div className="scene-help-heading"><div><h3><Link2 size={17}/>场景使用位置</h3><p>查看公共场景、分组覆盖与安全恢复入口。点击资源路径可返回场景编辑。</p></div><Chip size="sm" variant="soft">当前项目草稿</Chip></div>
  <Table variant="primary" className="wb-table scene-reference-table"><Table.ScrollContainer><Table.Content aria-label="场景引用"><Table.Header><Table.Column isRowHeader>使用位置</Table.Column><Table.Column>场景引用</Table.Column><Table.Column>来源 / 状态</Table.Column></Table.Header><Table.Body>{references.map((row,index)=>{
   const scene=resolveScenario(row.reference,choices),binding=bindingFor(config,{type:'scenario',path:row.reference}),hasResource=Object.hasOwn(config.resources,row.reference);
   const LocationIcon=row.kind==='common'?Settings2:row.kind==='recovery'?RefreshCw:Layers3;
   return <Table.Row key={`${row.kind}-${index}`}><Table.Cell><span className="scene-reference-location"><LocationIcon size={15} aria-hidden="true"/>{row.name}</span></Table.Cell><Table.Cell><div className="table-cell-stack scene-reference-resource">
    {scene.source!=='missing'&&!scene.issue&&<strong>{binding?.name??scene.title}</strong>}
    {hasResource?<Button variant="secondary" tone="accent" className="scene-reference-link" aria-label={row.reference} title={binding?'查看只读场景':'编辑此项目场景'} onPress={()=>onSelect(row.reference)}><FileJson size={13} aria-hidden="true"/><code>{row.reference}</code><ArrowUpRight size={13} aria-hidden="true"/></Button>:row.reference?<code className="scene-help-code">{row.reference}</code>:<span className="scene-reference-empty">未设置</span>}
   </div></Table.Cell><Table.Cell><div className="table-cell-stack"><div className="scene-reference-tags">
    {binding?<Chip size="sm" variant="soft" color="warning"><LockKeyhole size={12} aria-hidden="true"/><Chip.Label>公共资源 · v{binding.revision} · 只读</Chip.Label></Chip>:scene.source==='project'?<Chip size="sm" variant="soft" color="accent"><FileJson size={12} aria-hidden="true"/><Chip.Label>项目资源</Chip.Label></Chip>:scene.source==='builtin'?<Chip size="sm" variant="soft" color="success"><Box size={12} aria-hidden="true"/><Chip.Label>内置场景</Chip.Label></Chip>:null}
    {scene.issue&&<Chip size="sm" variant="soft" color={row.reference?'danger':'warning'}><TriangleAlert size={12} aria-hidden="true"/><Chip.Label>{!row.reference?'未设置':scene.source==='missing'?'场景缺失':'格式待修正'}</Chip.Label></Chip>}
    {row.inherited?<Chip size="sm" variant="soft"><CornerDownRight size={12} aria-hidden="true"/><Chip.Label>继承公共场景</Chip.Label></Chip>:row.kind==='group'?<Chip size="sm" variant="soft" color="accent">分组覆盖</Chip>:null}
   </div>{scene.issue&&<small className="scene-reference-issue" data-unset={!row.reference}>{scene.issue}</small>}</div></Table.Cell></Table.Row>;
  })}</Table.Body></Table.Content></Table.ScrollContainer></Table>
 </div>;
}

const builtinPresentation=[{Icon:MapPin,tone:'accent'},{Icon:Layers3,tone:'success'},{Icon:RadioTower,tone:'warning'}] as const;

export function ProjectSceneRules({onGuide}:{onGuide:()=>void}){
 return <div className="project-scene-help project-scene-rules">
  <section className="scene-help-section" aria-label="内置场景说明">
   <div className="scene-help-heading"><div><h3><Box size={17}/>内置场景</h3><p>无需导入，在“终端配置”的公共场景或分组场景中直接选择。</p></div><Button variant="secondary" tone="accent" onPress={onGuide}><BookOpen size={14}/>查看编写指南</Button></div>
   <div className="scene-help-grid">{builtinScenarios.map((scene,index)=>{const {Icon,tone}=builtinPresentation[index]??builtinPresentation[0];return <Card key={scene.reference} className="scene-help-card" data-tone={tone}><Card.Header><span className="scene-help-icon"><Icon size={19} aria-hidden="true"/></span><Card.Title>{scene.title}</Card.Title></Card.Header><Card.Content><p>{scene.description}</p><code className="scene-help-code">{scene.reference}</code></Card.Content><Card.Footer><span>适用协议</span>{scene.versions!.map(version=><Chip key={version} size="sm" variant="soft" color={tone}>{version}</Chip>)}</Card.Footer></Card>;})}</div>
   <Alert status="warning" className="scene-help-compatibility"><Alert.Indicator/><Alert.Content><Alert.Title>2011 终端请选择普通位置上报</Alert.Title><Alert.Description>批量位置上报与盲区补报使用 <code className="scene-help-code">0x0704</code>，仅支持 2013 / 2019。混合版本项目可为 2011 分组单独指定普通位置场景。</Alert.Description></Alert.Content></Alert>
  </section>
  <section className="scene-help-section" aria-label="场景使用规则">
   <div className="scene-help-heading"><div><h3><BookOpen size={17}/>使用与生效</h3><p>区分资源编辑、恢复入口与运行中的配置。</p></div></div>
   <div className="scene-help-grid">
    <Card className="scene-help-card" data-tone="accent"><Card.Header><Card.Title><FolderOpen size={16}/>项目资源</Card.Title><Chip size="sm" variant="soft" color="accent">先创建，再分配</Chip></Card.Header><Card.Content><p>在“资源编辑”中新建、从模板创建或导入场景，再到“终端配置”为公共场景或分组选择它。</p><p>引用路径如 <code className="scene-help-code">scenarios/main.json</code>；字段与步骤写法见“编写指南”。</p></Card.Content></Card>
    <Card className="scene-help-card" data-tone="warning"><Card.Header><Card.Title><RefreshCw size={16}/>恢复场景</Card.Title><Chip size="sm" variant="soft" color="warning">独立执行</Chip></Card.Header><Card.Content><p>在“运行与恢复”中显式配置。恢复场景需自行初始化所需变量和请求，并按需完成注册鉴权。</p><p>不会重放旧的 <code className="scene-help-code">pending</code> 请求，也不会自动重复原场景的一次性前置步骤。</p></Card.Content></Card>
    <Card className="scene-help-card" data-tone="success"><Card.Header><Card.Title><Save size={16}/>保存与生效</Card.Title><Chip size="sm" variant="soft" color="success">随项目保存</Chip></Card.Header><Card.Content><p>场景内容与引用关系随项目修订一起保存，下次启动使用保存后的配置。</p><p>当前运行继续使用启动时的配置快照；编辑和保存不会改动正在运行的终端。</p></Card.Content></Card>
   </div>
  </section>
 </div>;
}

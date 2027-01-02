import type {DashboardSnapshot} from './dashboard-model.ts';
import type {ActivityData} from './dashboard-activity-model.ts';
import type {AnomalyBody,AnomalyPage,Capabilities,CodecInspection,CodecMessage,Edition,HostKind,Json,MetricHistory,PacketBody,PacketPage,PacketQuery,Profile,ProjectConfig,ProjectDetails,ProjectDocument,ProjectIntentState,ProjectRunMonitor,ProjectRunSummary,ProjectSummary,ResourceDocument,RetentionStatus,RunGroupSummary,ScenarioPage,SessionSummary,TimelineEntry,UserSummary,SharedResourceData,SharedResourceKind,SharedResourceDetails,SharedResourcePage,SharedResourceUsagePage,SharedResourceUpdatePreview,ResourceTarget} from './contracts.ts';
import type {ProjectSort} from './project-tree-preferences.ts';
import type {ByteRange,ServerProbeResult} from './contracts.ts';
import type {TerminalPage,TerminalQuery} from './contracts.ts';
export interface ProjectSelection {projectId:string;revision:number}
export interface StartProjects {controlEpoch:string;requestId:string;projects:ProjectSelection[]}
export interface StopProjects {controlEpoch:string;requestId:string;projectIds:string[]}
export interface UserWorkspaceSnapshot {formatVersion:1;cursor:string;projects:ProjectSummary[];totalProjects:number;projectPageLimit:number;updatedAt:string}
export interface ProjectEvent {cursor:string;type:'snapshot'|'update'|'resync';snapshot:UserWorkspaceSnapshot;reason?:string}
export interface AccountContext {generation:string;session:SessionSummary;notice?:string}
export interface Initialization {registrationOpen:boolean;legacy:'empty'|'claimRequired'|'inProgress'|'complete'}
export interface ProjectRunHistoryPage {entries:ProjectRunSummary[];total:number;offset:number;limit:number}
export interface LabSource {format:'hex'|'json';version:Edition;text:string}
export interface LabNode {id:string;parent:string|null;name:string;revision:number;format:LabSource['format']|null;version:Edition|null;messageId:number|null;favorite:boolean;updatedAt:string}
export type LabEntry=LabNode&LabSource;
export type LabList={action:'list';scope:'children'|'favorites'|'recent'|'search';parent?:string|null;query?:string;version?:Edition;offset:number;limit:number};
export interface LabPage {entries:LabNode[];total:number}
export type LabOp=LabList|{action:'get'|'visit';id:string}|{action:'create';name:string;source?:LabSource;parent?:string|null}
 |{action:'copy';name:string;parent?:string|null;id:string}|{action:'favorite';id:string;favorite:boolean}
 |({id:string;revision:number}&({action:'delete'}|{action:'move';parent?:string|null;before?:string|null}|{action:'save';source:LabSource}|{action:'rename';name:string}));
export interface BitPreview {
 hex:string;
 changes:{frame:number;wire:string;checksum:number;expected:number}[];
}
export interface FrameCheck {
 ok:boolean;ranges:ByteRange[];
 kind:{type:'boundary'}|{type:'escape';count:number}|{type:'header';version:Edition;error:string|null}
  |{type:'length';declared:number;actual:number}|{type:'checksum';received:number;expected:number};
}
export interface FrameDiagnosis {
 wire:string;checks:FrameCheck[];repair:string|null;repairedChecksum:number|null;
}
export interface PacketSummary {
 messageId?:number;serial?:number;packet?:{index:number;total:number}|null;error?:string|null;
}
export interface ProjectOperations {
  labCheck:{input:{rows:LabSource[]};output:PacketSummary[]};
  labDiagnose:{input:LabSource;output:FrameDiagnosis|null};
  labPreviewBits:{input:{source:LabSource;path:string;rawHex:string;recalculate:boolean};output:BitPreview};
  labInspect:{input:LabSource&{physical?:boolean;group?:number};output:{inspection:CodecInspection;derived:string|null;rows?:number[];checksumIssues?:{frame:number;received:number;expected:number}[];diagnosis?:FrameDiagnosis|null}};
  labLibrary:{input:LabOp;output:LabPage|LabEntry|LabNode|null};
  serverProbe:{input:{host:string;port:number;transport:'tcp'|'udp'};output:ServerProbeResult};
  sharedResourceList:{input:{kind?:SharedResourceKind;offset:number;limit:number};output:SharedResourcePage};
  sharedResourceGet:{input:{resourceId:string;revision?:number};output:SharedResourceDetails};
  sharedResourceCreate:{input:{name:string;description:string;data:SharedResourceData};output:SharedResourceDetails};
  sharedResourceSave:{input:{resourceId:string;expectedRevision:number;name:string;description:string;data:SharedResourceData};output:SharedResourceDetails};
  sharedResourceDelete:{input:{resourceId:string;expectedRevision:number};output:null};
  sharedResourceUsage:{input:{resourceId:string;offset:number;limit:number};output:SharedResourceUsagePage};
  sharedResourceApply:{input:{resourceId:string;revision:number;target:ResourceTarget;inherited?:boolean;config:ProjectConfig};output:ProjectConfig};
  sharedResourceUpdatesPreview:{input:{resourceId:string;revision:number;projects:ProjectSelection[]};output:SharedResourceUpdatePreview};
  sharedResourceUpdatesApply:{input:{resourceId:string;revision:number;projects:ProjectSelection[]};output:ProjectDetails[]};
  dashboard:{input:{};output:DashboardSnapshot};
  dashboardActivity:{input:{from:string;until:string};output:ActivityData};
  capabilities:{input:{};output:Capabilities};snapshot:{input:{};output:UserWorkspaceSnapshot};
  codecEncode:{input:{message:CodecMessage};output:CodecInspection};codecDecode:{input:{hex:string;version?:Edition};output:CodecInspection};
  projectList:{input:{offset:number;limit:number;sort?:ProjectSort};output:ProjectSummary[]};projectGet:{input:{projectId:string;revision?:number};output:ProjectDetails};
  projectMove:{input:{projectId:string;targetProjectId:string;placement:'before'|'after';fromSort:ProjectSort};output:null};
  projectCreate:{input:{name:string;description:string;config:ProjectConfig};output:ProjectDetails};
  projectSave:{input:{projectId:string;expectedRevision:number;name:string;description:string;config:ProjectConfig};output:ProjectDetails};
  projectCopy:{input:{projectId:string;name:string};output:ProjectDetails};projectDelete:{input:{projectId:string};output:null};
  projectAutoRun:{input:{projectId:string;enabled:boolean};output:ProjectSummary};projectIntent:{input:{projectId:string};output:ProjectIntentState};projectRetention:{input:{projectId:string};output:RetentionStatus};
  projectImport:{input:{name:string;content:string;resources:Record<string,string>;profile:Profile|null};output:{project:ProjectDetails;importedRunId:string|null;warnings:string[]}};
  projectExport:{input:{projectId:string};output:{document:ProjectDocument;warnings:string[]}};
  profileExport:{input:{projectId:string};output:{profile:Profile;resources:Record<string,string>;cliArguments:string[];warnings:string[]}};
  projectResource:{input:{projectId:string;revision?:number;name:string};output:ResourceDocument};
  projectsPreview:{input:{projects:ProjectSelection[]};output:Json};projectsStart:{input:StartProjects;output:RunGroupSummary};projectsStop:{input:StopProjects;output:RunGroupSummary};
  runGet:{input:{runId:string};output:ProjectRunSummary};runFrozen:{input:{runId:string};output:Json};runHistory:{input:{projectId:string;offset:number;limit:number};output:ProjectRunHistoryPage};
  runGroup:{input:{groupId:string};output:RunGroupSummary};requestResult:{input:{requestId:string};output:RunGroupSummary};runMonitor:{input:{runId:string;summaryOnly?:boolean};output:ProjectRunMonitor};
  runTerminals:{input:{runId:string;query:TerminalQuery};output:TerminalPage};
  runEvents:{input:{runId:string;terminalId?:string|null;offset:number;limit:number};output:TimelineEntry[]};runEvent:{input:{runId:string;eventId:string};output:TimelineEntry};runReport:{input:{runId:string};output:Json};
  runPackets:{input:{runId:string;query:PacketQuery};output:PacketPage};runPacket:{input:{runId:string;eventId:string};output:PacketBody};
  runAnomalies:{input:{runId:string;query:PacketQuery};output:AnomalyPage};runAnomaly:{input:{runId:string;anomalyId:string};output:AnomalyBody};runMetrics:{input:{runId:string;query:PacketQuery};output:MetricHistory};
  runInteract:{input:{runId:string;terminalId:string;body?:Json;rawHex?:string};output:Json};
  runScenario:{input:{runId:string;terminalId:string;offset:number;limit:number};output:ScenarioPage};runSend:{input:{runId:string;terminalId:string;body?:Json;rawHex?:string};output:Json};runAdvance:{input:{runId:string;terminalId:string;expectedPath:string};output:Json};
  legacyClaim:{input:{formerPassword?:string};output:Json};legacyReceipt:{input:{};output:Json};
}
export type ProjectOperation=keyof ProjectOperations;
export interface ProjectAdapter {
 guardClose?:(guard:(finish:()=>void)=>void)=>()=>void;
 readonly kind:HostKind;readonly scope:string;readonly preferenceScope?:string;
 call<K extends ProjectOperation>(operation:K,input:ProjectOperations[K]['input']):Promise<ProjectOperations[K]['output']>;
 subscribe(cursor:string,event:(event:ProjectEvent)=>void,error:(error:unknown)=>void):()=>void;
 openFile():Promise<ResourceDocument|null>;saveFile(name:string,content:string):Promise<void>;
}
export interface DesktopWorkspace {
 info():Promise<{root:string;platform:string;arch:string;build:'Debug'|'Release';supported:number;actual:number|null}>;
 openDirectory():Promise<void>;
 retry():Promise<void>;
}
export interface AccountConnection {
 readonly workspace?:DesktopWorkspace;
 readonly kind:HostKind;
 openRepository?():Promise<void>;
 onAboutRequested?(show:()=>void):Promise<()=>void>;
 saveLicenses(content:string):Promise<void>;
 initialization():Promise<Initialization>;current():Promise<AccountContext|null>;login(username:string,password:string,remember?:boolean):Promise<AccountContext>;
 register(username:string,password:string):Promise<UserSummary>;logout(context:AccountContext):Promise<void>;changePassword(context:AccountContext,current:string,next:string):Promise<void>;
 bind(context:AccountContext):ProjectAdapter;
}

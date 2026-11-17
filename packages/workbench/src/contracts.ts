import {LocalizedError} from './localization.ts';
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Edition = "2011" | "2013" | "2019";
export type HostKind = "desktop" | "web";
export type ThemePreference = "dark" | "light" | "system";
export interface SimulatorError { category: string; message: string; path?: string | null; rawHex?: string | null; code?:string|null; messageParams?:Record<string,string> }
export class HostError extends Error {
  readonly detail: SimulatorError;
  constructor(detail: SimulatorError) { super(detail.message); this.name = "HostError"; this.detail = detail; }
}
export interface Capabilities { formatVersion: 1; executionLocation: string; messages: MessageCapability[] }
export interface MessageCapability { messageId: number; name: string; versions: Edition[] }
export interface ServerAddress { transport: "tcp" | "udp"; host: string; port: number }
export interface GroupConfig { name?: string; version: Edition; range: { start: string; end: string }; count: number; scenario?: string; server?: Partial<ServerAddress> }
export interface Profile {
  formatVersion: 1;
  server: ServerAddress;
  scenario?: string; duration?: string; rampUp?: string; groups: GroupConfig[];
  limits?: { [key: string]: Json }; generation?: { [key: string]: Json };
}
export interface FrameHeader { messageId: number; version: Edition | null; phoneNumber: string; serialNumber: number; encryption?: number; reserved?: boolean; packet?: { total: number; index: number } | null }
export interface MessageBody { type: string; data?: Json }
export interface CodecMessage { header: FrameHeader; body: MessageBody; maxBodyBytesPerFrame?: number }
export interface ByteRange { start: number; end: number }
export interface TraceField { path: string; rawHex: string; value: Json; span: { view: "wire" | "unescaped" | "body" | "reassembled"; range: ByteRange }; wireRanges: { frame: number; range: ByteRange }[] }
export interface CodecInspection { frames: string[]; unescapedFrames:string[]; bodyHex: string; header: FrameHeader; body: MessageBody | null; fields: TraceField[]; error: SimulatorError | null }
export interface RunPreview { formatVersion: 1; [key: string]: Json }
export interface Scenario { formatVersion: 1; name: string; variables?: { [key: string]: Json }; steps: Json[] }
export interface UserSummary { id: string; username: string; createdAt: string }
export interface SessionSummary { user: UserSummary; expiresAt: string }
export type RunDurationPolicy = { mode: "finite"; duration: string } | { mode: "continuous" };
export type ReconnectPolicy = { mode: "finite"; attempts: number } | { mode: "continuous" };
export type RecoveryEntry = { source: "disabled" } | { source: "builtin" } | { source: "scenario"; reference: string };
export interface ProjectExecutionPolicy { duration: RunDurationPolicy; reconnect: ReconnectPolicy; failure: "continue" | "stopProject"; recovery: RecoveryEntry }
export interface RetentionPolicy { recentSeconds: number; recentBytes: number; anomalyBeforeSeconds: number; anomalyAfterSeconds: number; anomalyBytes: number; metricBucketSeconds: number; metricRetentionSeconds: number; historyRuns: number }
export type ResourceTarget={type:'commonServer'}|{type:'groupServer';index:number}|{type:'scenario';path:string};
export interface ResourceBinding {target:ResourceTarget;resourceId:string;revision:number;name:string;inherited?:boolean}
export type SharedResourceKind='server'|'scenario';
export type SharedResourceData={kind:'server';host:string;tcpPort:number|null;udpPort:number|null}|{kind:'scenario';content:string};
export interface SharedResourceSummary {id:string;kind:SharedResourceKind;name:string;description:string;revision:number;latestRevision:number;deleted:boolean;createdAt:string;updatedAt:string;compatibleVersions:Edition[];server?:{host:string;tcpPort:number|null;udpPort:number|null}}
export interface SharedResourceDetails extends SharedResourceSummary {data:SharedResourceData}
export interface SharedResourcePage {entries:SharedResourceSummary[];total:number;offset:number;limit:number}
export interface ServerProbeResult {target:{host:string;port:number;transport:'tcp'|'udp'};status:'tcpConnected'|'udpResponded'|'udpUnconfirmed'|'connectionRefused'|'resolveFailed'|'timedOut'|'failed';durationMs:number;remoteAddress:string|null;detail:string|null}
export interface SharedResourceUsage {projectId:string;projectName:string;projectRevision:number;activeRun:boolean;bindings:ResourceBinding[]}
export interface SharedResourceUsagePage {entries:SharedResourceUsage[];total:number;offset:number;limit:number}
export interface ResourceChange {target:ResourceTarget;before:Json;after:Json}
export interface SharedResourceUpdatePreview {resource:SharedResourceDetails;projects:{projectId:string;name:string;expectedRevision:number;activeRun:boolean;changes:ResourceChange[]}[]}
export interface ProjectServerDefaults {host:string;tcpPort:number|null;udpPort:number|null}
export interface ProjectConfig { profile: Profile;serverDefaults?:ProjectServerDefaults|null; resources: Record<string, string>; execution: ProjectExecutionPolicy; retention: RetentionPolicy;resourceBindings?:ResourceBinding[] }
export type RunLifecycle = "accepted" | "running" | "stopping" | "finished";
export interface RunHealth { state: "healthy" | "degraded"; reasons: string[]; lastSentAt: string | null; lastReceivedAt: string | null; lastPersistedAt: string | null; droppedObservations: number }
export interface ProjectRunSummary { id: string; projectId: string; revision: number; requestId: string; lifecycle: RunLifecycle; outcome: "passed" | "failed" | "cancelled" | "interrupted" | null; health: RunHealth; createdAt: string; updatedAt: string; deadlineAt: string | null; resumedFromRunId: string | null }
export interface ProjectSummary { id: string; name: string; description: string; revision: number; autoRunOnHostStart: boolean; createdAt: string; updatedAt: string; activeRun: ProjectRunSummary | null }
export interface ProjectRevision { projectId: string; revision: number; config: ProjectConfig; createdAt: string }
export interface ProjectDetails { summary: ProjectSummary; revision: ProjectRevision }
export interface ProjectObservationStatus { retainedEvents: number; retainedBytes: number; capacityEvents: number; capacityBytes: number; maxAgeSeconds: number; evictedEvents: number; expiredEvents: number; oversizedEvents: number; queueDroppedEvents: number; oldestAt: string | null; newestAt: string | null }
export interface ProjectRunMonitor { run: ProjectRunSummary; snapshot: Json; retainedEvents: number; observation: ProjectObservationStatus }
export interface ProjectTerminal { id:string;phoneNumber:string;version:Edition;state:string;pendingRequests:number;reconnectAttempts:number;generation:string;error:SimulatorError|null }
export interface TerminalQuery {offset:number;limit:number;search?:string;stateMatches?:string[];selectedId?:string|null;revealSelected?:boolean}
export interface TerminalPage {entries:ProjectTerminal[];selected:ProjectTerminal|null;total:number;created:number;prepared:number;offset:number;limit:number;summary:{total:number;online:number;reconnecting:number;failed:number;other:number}}
export interface PacketPersistenceHealth { droppedEvents: number; pendingEvents: number; lastPersistedAt: string | null; lastError: string | null; firstLostAt: string | null; lastLostAt: string | null }
export interface PacketCursor { timestamp: string; eventId: string }
export interface PacketQuery { terminalId: string | null; from: string | null; until: string | null; before: PacketCursor | null; limit: number }
export interface PacketGap { reason: string; firstAt: string; lastAt: string; affectedEvents: number }
export interface PacketPage { entries: TimelineEntry[]; next: PacketCursor | null; gaps: PacketGap[] }
export type PacketBody = { state: "available"; entry: TimelineEntry } | { state: "gap"; reason: string };
export interface AnomalySummary { id: string; terminalId: string | null; kind: string; firstAt: string; lastAt: string; occurrences: number; retainedEvents: number; omittedEvents: number; truncated: boolean }
export interface AnomalyContext { summary: AnomalySummary; events: TimelineEntry[] }
export interface AnomalyPage { entries: AnomalySummary[]; next: PacketCursor | null; gaps: PacketGap[] }
export type AnomalyBody = { state: "available"; context: AnomalyContext } | { state: "gap"; reason: string };
export interface MetricBucket { terminalId: string; bucketAt: string; bucketSeconds: number; counts: Json }
export interface MetricHistory { buckets: MetricBucket[]; next: PacketCursor | null; cumulative: Record<string, Json>; gaps: PacketGap[] }
export interface RetentionStatus { controlEpoch: string; expiredBefore: string | null; projectHistoryRemoved: number; artifactBytes: number; hostBudgetBytes: number; pendingFileDeletions: number; lastMaintenanceAt: string | null; lastError: string | null }
export interface RunGroupMember { projectId: string; runId: string | null; error: SimulatorError | null }
export interface RunGroupSummary { id: string; requestId: string; members: RunGroupMember[]; createdAt: string }
export interface ProjectDocument { formatVersion: 1; documentType: "project"; name: string; description: string; config: ProjectConfig }
export type TaskState = "running" | "passed" | "failed" | "cancelled" | "interrupted";
export interface TaskSummary { id: string; requestId: string; kind: "batch" | "scenario" | "terminal"; state: TaskState; createdAt: string; updatedAt: string; target: string; terminalCount: number; snapshot: Json; historyGap: boolean }
export interface TimelineEntry { id: string; taskId: string; source: "terminal" | "scenario" | "host"; terminalId: string | null; messageId: number | null; direction: "send" | "receive" | "state"; status: string; timestamp: string; requestId: string | null; detail: Json }
export interface WorkspaceSnapshot { formatVersion: 1; cursor: string; tasks: TaskSummary[]; events: TimelineEntry[]; droppedEvents: number; eventRetention?: number; updatedAt: string }
export interface HostEvent { cursor: string; type: "snapshot" | "resync" | "update"; snapshot?: WorkspaceSnapshot; reason?: string; eventsDelta?: boolean }
export interface ScenarioPage { progress: Record<string,Json>; steps: Json[]; total: number; offset: number; dropped: number; historyGap?: boolean }
export interface ResourceDocument { name: string; content: string; origin: "local" | "browser" | "server"; resources?: Record<string,string> }
export interface StartRequest { requestId: string; kind: "batch" | "scenario" | "terminal"; profile: Profile; scenario?: Scenario; mode?: "continuous" | "step"; resources?: Record<string,string>; resourceBase?:string }
export interface Operations {
  capabilities: { input: Record<string, never>; output: Capabilities };
  codecEncode: { input: { message: CodecMessage }; output: CodecInspection };
  codecDecode: { input: { hex: string; version?: Edition }; output: CodecInspection };
  plan: { input: { profile: Profile; resources?: Record<string, string>; resourceBase?:string }; output: RunPreview };
  snapshot: { input: Record<string, never>; output: WorkspaceSnapshot };
  overview: { input: Record<string, never>; output: WorkspaceSnapshot };
  scenarioPage: { input: { taskId: string; terminalId: string; offset: number; limit: number }; output: ScenarioPage };
  event: { input: { eventId: string }; output: TimelineEntry };
  start: { input: StartRequest; output: TaskSummary };
  stop: { input: { taskId: string }; output: TaskSummary };
  advance: { input: { taskId: string; terminalId: string; expectedPath: string }; output: TaskSummary };
  task: { input: { taskId: string }; output: TaskSummary };
  send: { input: { taskId: string; terminalId: string; body?: MessageBody; rawHex?: string }; output: { requestId: string } };
  report: { input: { taskId: string }; output: Json };
  resources: { input: Record<string, never>; output: string[] };
  resourceRead: { input: { name: string }; output: ResourceDocument };
  resourceSave: { input: { name: string; content: string }; output: ResourceDocument };
}
export type Operation = keyof Operations;
export interface HostAdapter {
  readonly kind: HostKind;
  call<K extends Operation>(operation: K, input: Operations[K]["input"]): Promise<Operations[K]["output"]>;
  subscribe(cursor: string, onEvent: (event: HostEvent) => void, onError: (error: HostError) => void): () => void;
  openFile(): Promise<ResourceDocument | null>;
  saveFile(name: string, content: string): Promise<void>;
  preference(key: string): Promise<string | null>;
  setPreference(key: string, value: string): Promise<void>;
}
export interface NativeBridge {
  invoke<T>(command: string, args: Record<string, unknown>): Promise<T>;
  listen(event: string, handler: (payload: HostEvent) => void): Promise<() => void>;
  openFile(): Promise<ResourceDocument | null>;
  saveFile(name: string, content: string): Promise<void>;
}
export interface ProjectIntentState { desiredState: "running" | "stopped"; acceptedRunId: string | null; controlGeneration: string; recoveryResult: Json | null }
export function hostError(error: unknown): HostError {
  if (error instanceof HostError) return error;
  if (error instanceof LocalizedError) return new HostError({category:"configuration",message:error.message,code:`validation.${error.key}`,messageParams:Object.fromEntries(Object.entries(error.params??{}).map(([key,value])=>[key,String(value)]))});
  if (typeof error === "object" && error !== null && "category" in error && "message" in error) return new HostError(error as SimulatorError);
  return new HostError({ category: "io", message: error instanceof Error ? error.message : String(error) });
}

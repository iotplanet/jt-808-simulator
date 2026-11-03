export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Edition = "2011" | "2013" | "2019";
export type HostKind = "desktop" | "web";
export type ThemePreference = "dark" | "light" | "system";
export interface SimulatorError { category: string; message: string; path?: string | null; rawHex?: string | null }
export class HostError extends Error {
  readonly detail: SimulatorError;
  constructor(detail: SimulatorError) { super(detail.message); this.name = "HostError"; this.detail = detail; }
}
export interface ReferenceAvailability { id: string; compiled: boolean; configured: boolean; enabled: boolean; executionLocation: string; sampling: Json }
export interface Capabilities { formatVersion: 1; executionLocation: string; reference: ReferenceAvailability; messages: MessageCapability[] }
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
export type TaskState = "running" | "passed" | "failed" | "cancelled" | "interrupted";
export interface TaskSummary { id: string; requestId: string; kind: "batch" | "scenario" | "terminal"; state: TaskState; createdAt: string; updatedAt: string; target: string; terminalCount: number; snapshot: Json; historyGap: boolean }
export interface TimelineEntry { id: string; taskId: string; source: "terminal" | "scenario" | "xtreamSse" | "host"; terminalId: string | null; messageId: number | null; direction: "send" | "receive" | "state"; status: string; timestamp: string; requestId: string | null; detail: Json }
export interface WorkspaceSnapshot { formatVersion: 1; cursor: string; tasks: TaskSummary[]; events: TimelineEntry[]; droppedEvents: number; eventRetention?: number; updatedAt: string }
export interface HostEvent { cursor: string; type: "snapshot" | "resync" | "update"; snapshot?: WorkspaceSnapshot; reason?: string; eventsDelta?: boolean }
export interface ScenarioPage { progress: Record<string,Json>; steps: Json[]; total: number; offset: number; dropped: number; historyGap?: boolean }
export interface ResourceDocument { name: string; content: string; origin: "local" | "browser" | "server"; resources?: Record<string,string> }
export interface StartRequest { requestId: string; kind: "batch" | "scenario" | "terminal"; profile: Profile; scenario?: Scenario; mode?: "continuous" | "step"; resources?: Record<string,string>; resourceBase?:string }
export interface Operations {
  capabilities: { input: Record<string, never>; output: Capabilities };
  codecEncode: { input: { message: CodecMessage }; output: CodecInspection };
  codecDecode: { input: { hex: string; version?: Edition }; output: CodecInspection };
  compare: { input: { formatVersion: 1; message: CodecMessage }; output: Json };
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
  referenceConfigure: { input: { settings: Json }; output: ReferenceAvailability };
  referenceObserve: { input: { taskId:string; terminalId:string; enabled:boolean }; output:Json };
  referenceSessions: { input: { taskId:string; terminalId:string }; output:Json };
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
export function hostError(error: unknown): HostError {
  if (error instanceof HostError) return error;
  if (typeof error === "object" && error !== null && "category" in error && "message" in error) return new HostError(error as SimulatorError);
  return new HostError({ category: "io", message: error instanceof Error ? error.message : String(error) });
}

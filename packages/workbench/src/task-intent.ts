import type {HostAdapter,StartRequest,TaskSummary} from "./contracts.ts";

function newRequestId():string {
  // getRandomValues is also available on LAN HTTP origins, where browsers
  // withhold randomUUID. Keep UUID v4 randomness without requiring HTTPS.
  const bytes=crypto.getRandomValues(new Uint8Array(16));
  bytes[6]=(bytes[6]&0x0f)|0x40;
  bytes[8]=(bytes[8]&0x3f)|0x80;
  const hex=Array.from(bytes,byte=>byte.toString(16).padStart(2,"0")).join("");
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
}

export async function pendingStart(adapter:HostAdapter,kind:StartRequest["kind"]):Promise<StartRequest|null> {
  const saved=await adapter.preference(`pending-start.${kind}`);
  return saved?JSON.parse(saved) as StartRequest:null;
}
// Persist the entire intent before sending. A reload or lost response retries
// the exact accepted input, even if the currently visible form has changed.
export async function startTask(adapter:HostAdapter,intent:Omit<StartRequest,"requestId">):Promise<TaskSummary> {
  const request=await pendingStart(adapter,intent.kind)??{...structuredClone(intent),requestId:newRequestId()};
  await adapter.setPreference(`pending-start.${intent.kind}`,JSON.stringify(request));
  const task=await adapter.call("start",request);
  await adapter.setPreference(`pending-start.${intent.kind}`,"");
  return task;
}
export async function discardStart(adapter:HostAdapter,kind:StartRequest["kind"]):Promise<void> {
  await adapter.setPreference(`pending-start.${kind}`,"");
}

import type {HostEvent, WorkspaceSnapshot} from "./contracts";

// Counters are authoritative absolute values. Replay only appends the newly
// retained entries; duplicate event IDs must never duplicate a timeline row.
export function mergeWorkspaceEvent(previous:WorkspaceSnapshot|undefined,event:HostEvent):WorkspaceSnapshot|undefined {
  const next=event.snapshot;
  if(!next)return previous;
  if(!event.eventsDelta||!previous)return next;
  const entries=new Map(previous.events.map(entry=>[entry.id,entry]));
  for(const entry of next.events)entries.set(entry.id,entry);
  const events=Array.from(entries.values()).slice(-(next.eventRetention??2000));
  return {...next,events};
}

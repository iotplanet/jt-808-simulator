import {formatDateTime} from './display-time.ts';
import {translate as t} from './localization.ts';
import {codecTemplate} from './codec-templates.ts';
import type {TimelineEntry,SimulatorError} from "./contracts";

export function object(value:unknown):Record<string,any> {
  return typeof value==="object"&&value!==null&&!Array.isArray(value)?value as Record<string,any>:{};
}

export function terminalTraffic(events:TimelineEntry[],taskId:string,terminalId:string):TimelineEntry[] {
  return events.filter(event=>event.taskId===taskId&&event.terminalId===terminalId&&event.source==="terminal"&&(event.direction==="send"||event.direction==="receive")).reverse();
}

export function packetContent(event:TimelineEntry) {
  const detail=object(event.detail);const message=object(detail.message);const decoded=object(detail.body);
  const frames=event.direction==="send"?detail.frames:message.frames;
  const wires:string[]=Array.isArray(frames)?frames.flatMap(frame=>typeof frame==="string"?[frame]:typeof object(frame).wire==="string"?[object(frame).wire]:[]):[];
  const omitted=detail.payloadOmitted===true||message.payloadOmitted===true;
  // Keep malformed protocol bytes for inspection, but never silently skip a missing fragment.
  const hasWire=!omitted&&event.source==="terminal"&&(event.direction==="send"||event.direction==="receive")
    &&Array.isArray(frames)&&wires.length>0&&wires.length===frames.length&&wires.every(wire=>wire.trim().length>0);
  return {
    frames:wires,omitted,hasWire,
    header:message.header??detail.header??null,
    body:object(decoded.decoded).body??(decoded.status?decoded:null),
    diagnostic:typeof object(decoded.error).message==="string"?decoded.error as SimulatorError:undefined,
    error:typeof object(decoded.error).message==="string"?decoded.error.message:undefined,
    serial:detail.serial??object(message.header??detail.header).serialNumber,
  };
}

export function messageLabel(id:number|null) {
  return id===null?t('monitor:messages.unknown'):`0x${id.toString(16).toUpperCase().padStart(4,"0")} ${codecTemplate(id)?.title??t('monitor:messages.extension')}`;
}

export function packetDocumentName(entry:TimelineEntry,phoneNumber:string){
 const id=entry.messageId===null?'raw':'0x'+entry.messageId.toString(16).toUpperCase().padStart(4,'0');
 const clock=formatDateTime(entry.timestamp).slice(11).replace(/\D/g,'');
 return [id,phoneNumber,clock].filter(Boolean).join('-')+'.hex';
}

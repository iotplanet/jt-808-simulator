import type {TimelineEntry} from "./contracts";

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
  return {
    frames:wires,
    omitted:detail.payloadOmitted===true||message.payloadOmitted===true,
    header:message.header??detail.header??null,
    body:object(decoded.decoded).body??(decoded.status?decoded:null),
    error:typeof object(decoded.error).message==="string"?decoded.error.message:undefined,
    serial:detail.serial??object(message.header??detail.header).serialNumber,
  };
}

const messageNames:Record<number,string>={0x0001:"终端通用应答",0x0002:"心跳",0x0003:"注销",0x0100:"终端注册",0x0102:"终端鉴权",0x0104:"查询参数应答",0x0107:"查询属性应答",0x0200:"位置上报",0x0201:"位置查询应答",0x0704:"批量位置上报",0x8001:"平台通用应答",0x8100:"注册应答",0x8103:"设置参数",0x8104:"查询参数",0x8106:"查询指定参数",0x8107:"查询终端属性",0x8201:"查询位置",0x8300:"文本下发"};
export function messageLabel(id:number|null) {
  return id===null?"未识别报文":`0x${id.toString(16).toUpperCase().padStart(4,"0")} ${messageNames[id]??"扩展消息"}`;
}

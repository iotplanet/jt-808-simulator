import type {CodecMessage,Edition,MessageBody} from './contracts';

interface CodecTemplate {
 messageId:number;title:string;direction:'uplink'|'downlink';versions:readonly Edition[];
 body:(version:Edition)=>MessageBody;
}
const all:readonly Edition[]=['2011','2013','2019'];
const modern:readonly Edition[]=['2013','2019'];
const identifierWidths={2011:{manufacturer:5,model:8,id:7},2013:{manufacturer:5,model:20,id:7},2019:{manufacturer:11,model:30,id:30}};
function fixedAsciiHex(text:string,width:number){return Array.from(text,char=>char.charCodeAt(0).toString(16).padStart(2,'0')).join('').toUpperCase().padEnd(width*2,'0');}
function identifiers(version:Edition,properties=false){
 const widths=identifierWidths[version];
 return {manufacturer:fixedAsciiHex('SIM01',properties?5:widths.manufacturer),terminalModel:fixedAsciiHex('SIM808',widths.model),terminalId:fixedAsciiHex('0000001',widths.id)};
}
function position(){return {alarm:0,status:3,latitude:31230400,longitude:121473700,altitude:10,speed:123,direction:90,time:{year:2026,month:11,day:1,hour:12,minute:0,second:0},extras:[]};}
function parameters(){return [{id:0x0001,value:'0000003C'},{id:0x0029,value:'0000000A'}];}

/** Complete example messages for the offline codec, rather than automatic terminal actions. */
export const codecTemplates:readonly CodecTemplate[]=[
 {messageId:0x0001,title:'终端通用应答',direction:'uplink',versions:all,body:()=>({type:'terminalAck',data:{replySerialNumber:1,replyMessageId:0x8300,result:0}})},
 {messageId:0x0002,title:'终端心跳',direction:'uplink',versions:all,body:()=>({type:'heartbeat'})},
 {messageId:0x0003,title:'终端注销',direction:'uplink',versions:all,body:()=>({type:'logout'})},
 {messageId:0x0100,title:'终端注册',direction:'uplink',versions:all,body:version=>({type:'registration',data:{provinceId:31,cityId:115,...identifiers(version),plateColor:1,vehicleIdentification:'沪A12345'}})},
 {messageId:0x0102,title:'终端鉴权',direction:'uplink',versions:all,body:version=>({type:'authentication',data:{authenticationCode:'simulator-auth',...(version==='2019'?{imei:'123456789012345',softwareVersion:'SIM808-1.0'}:{})}})},
 {messageId:0x0104,title:'查询终端参数应答',direction:'uplink',versions:all,body:()=>({type:'parameterReply',data:{replySerialNumber:1,items:parameters()}})},
 {messageId:0x0107,title:'查询终端属性应答',direction:'uplink',versions:modern,body:version=>({type:'propertiesReply',data:{terminalType:0x0101,...identifiers(version,true),iccid:'89860012345678901234',hardwareVersion:'HW-1.0',firmwareVersion:'FW-1.0',gnss:3,communication:1}})},
 {messageId:0x0200,title:'位置信息汇报',direction:'uplink',versions:all,body:()=>({type:'position',data:position()})},
 {messageId:0x0201,title:'位置信息查询应答',direction:'uplink',versions:all,body:()=>({type:'positionReply',data:{replySerialNumber:1,position:position()}})},
 {messageId:0x0704,title:'定位数据批量上传',direction:'uplink',versions:modern,body:()=>({type:'batchLocation',data:{kind:'normal',records:[position(),{...position(),longitude:121473800}]}})},
 {messageId:0x8001,title:'平台通用应答',direction:'downlink',versions:all,body:()=>({type:'platformAck',data:{replySerialNumber:1,replyMessageId:0x0200,result:0}})},
 {messageId:0x8100,title:'终端注册应答',direction:'downlink',versions:all,body:()=>({type:'registrationAck',data:{replySerialNumber:1,result:0,authenticationCode:'simulator-auth'}})},
 {messageId:0x8103,title:'设置终端参数',direction:'downlink',versions:all,body:()=>({type:'setParameters',data:{items:parameters()}})},
 {messageId:0x8104,title:'查询终端参数',direction:'downlink',versions:all,body:()=>({type:'queryParameters'})},
 {messageId:0x8106,title:'查询指定终端参数',direction:'downlink',versions:modern,body:()=>({type:'querySpecificParameters',data:{ids:[0x0001,0x0029]}})},
 {messageId:0x8107,title:'查询终端属性',direction:'downlink',versions:modern,body:()=>({type:'queryProperties'})},
 {messageId:0x8201,title:'位置信息查询',direction:'downlink',versions:all,body:()=>({type:'positionQuery'})},
 {messageId:0x8300,title:'文本信息下发',direction:'downlink',versions:all,body:version=>({type:'text',data:{flags:4,...(version==='2019'?{textType:1}:{}),text:'测试消息：请注意行车安全'}})},
];
export function codecTemplate(messageId:number){return codecTemplates.find(item=>item.messageId===messageId);}
export function createCodecTemplate(version:Edition,messageId:number):CodecMessage{
 const item=codecTemplate(messageId);
 if(!item||!item.versions.includes(version))throw new RangeError(`协议 ${version} 不支持消息模板 0x${messageId.toString(16).toUpperCase().padStart(4,'0')}`);
 return {header:{version,messageId,phoneNumber:version==='2019'?'00000000013800000001':'013800000001',serialNumber:1,encryption:0,reserved:false},body:item.body(version),maxBodyBytesPerFrame:1023};
}

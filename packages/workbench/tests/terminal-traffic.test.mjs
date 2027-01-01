import test from "node:test";
import assert from "node:assert/strict";
import {packetContent,packetDocumentName,terminalTraffic} from "../src/terminal-traffic.ts";

test("terminal traffic isolates exact task and terminal identities without mutating retained order",()=>{
  const event={taskId:"task-a",terminalId:"00000000000000000001",source:"terminal",direction:"send",detail:null};
  const events=[{...event,id:"first"},{...event,id:"other-task",taskId:"task-b"},{...event,id:"other-terminal",terminalId:"1"},{...event,id:"server",source:"external"},{...event,id:"state",direction:"state"},{...event,id:"latest",direction:"receive"}];
  assert.deepEqual(terminalTraffic(events,"task-a",event.terminalId).map(item=>item.id),["latest","first"]);
  assert.equal(events[0].id,"first");
});

test("sent and received fragmented wire data preserve frame boundaries and structured responses",()=>{
  const sent=packetContent({direction:"send",detail:{serial:42,frames:["7E01007E","7E02007E"],payloadOmitted:false}});
  assert.deepEqual(sent.frames,["7E01007E","7E02007E"]);assert.equal(sent.serial,42);
  const received=packetContent({direction:"receive",detail:{message:{header:{serialNumber:7},frames:[{wire:"7E81007E"},{wire:"7E80017E"}]},body:{status:"structured",decoded:{body:{type:"platformAck",data:{result:0}}}}}});
  assert.deepEqual(received.frames,["7E81007E","7E80017E"]);assert.equal(received.body.type,"platformAck");assert.equal(received.header.serialNumber,7);
});

test("oversized and missing details remain explicit while invalid received bodies retain their error and raw",()=>{
  for(const direction of ["send","receive"])assert.equal(packetContent({direction,detail:{payloadOmitted:true,frames:null,header:{serialNumber:1}}}).omitted,true);
  assert.deepEqual(packetContent({direction:"receive",detail:null}).frames,[]);
  const packet=packetContent({direction:"receive",detail:{body:{status:"invalid",raw:"ABCD",error:{message:"bad length"}}}});
  assert.equal(packet.error,"bad length");assert.equal(packet.body.raw,"ABCD");
});

test("lab copies preserve wire order, leading zeroes and invalid payloads without inventing missing frames",()=>{
 const event={source:"terminal",direction:"receive",messageId:0x0200,timestamp:"2026-01-02T20:30:15.123"};
 const packet=(frames,extra={})=>packetContent({...event,detail:{message:{frames,...extra}}});
 assert.equal(packetDocumentName(event,"013912345678"),"0x0200-013912345678-203015123.hex");
 const raw=packet([{wire:"7e 7D 02"},{wire:"FF"}]);
 assert.equal(raw.hasWire,true);
 assert.equal(raw.frames.join("\n"),"7e 7D 02\nFF");
 for(const frames of [null,[],[{}, "7E"],["7E",null],["7E"," "]])assert.equal(packet(frames).hasWire,false);
 assert.equal(packet(["7E"],{payloadOmitted:true}).hasWire,false);
 assert.equal(packetContent({...event,direction:"send",detail:{frames:["7E"]}}).hasWire,true);
});

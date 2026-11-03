import test from "node:test";
import assert from "node:assert/strict";
import {packetContent,terminalTraffic} from "../src/terminal-traffic.ts";

test("terminal traffic isolates exact task and terminal identities without mutating retained order",()=>{
  const event={taskId:"task-a",terminalId:"00000000000000000001",source:"terminal",direction:"send",detail:null};
  const events=[{...event,id:"first"},{...event,id:"other-task",taskId:"task-b"},{...event,id:"other-terminal",terminalId:"1"},{...event,id:"server",source:"xtreamSse"},{...event,id:"state",direction:"state"},{...event,id:"latest",direction:"receive"}];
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

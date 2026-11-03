import {test} from "node:test";
import assert from "node:assert/strict";
import {mergeWorkspaceEvent} from "../src/workspace-events.ts";

test("delta replay deduplicates, bounds retained events and replaces absolute counters",()=>{
  const snapshot={cursor:"test:1",tasks:[],events:[{id:"a"},{id:"b"}],eventRetention:3,droppedEvents:4};
  const update={type:"update",cursor:"test:2",eventsDelta:true,snapshot:{...snapshot,cursor:"test:2",events:[{id:"b"},{id:"c"},{id:"d"}],droppedEvents:7}};
  const merged=mergeWorkspaceEvent(snapshot,update);
  assert.deepEqual(merged.events.map(event=>event.id),["b","c","d"]);
  assert.equal(merged.droppedEvents,7);
  assert.deepEqual(mergeWorkspaceEvent(merged,update),merged);
  assert.equal(mergeWorkspaceEvent(merged,{...update,eventsDelta:false}),update.snapshot);
  assert.equal(mergeWorkspaceEvent(undefined,update),update.snapshot);
});

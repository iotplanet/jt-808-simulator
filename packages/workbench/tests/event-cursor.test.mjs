import {test} from "node:test";
import assert from "node:assert/strict";
import {cursorAdvances} from "../src/event-cursor.ts";
test("replayed and late snapshots do not replace newer authoritative counters",()=>{
  assert.equal(cursorAdvances("generation:12","generation:12"),false);
  assert.equal(cursorAdvances("generation:12","generation:11"),false);
  assert.equal(cursorAdvances("generation:12","generation:13"),true);
  assert.equal(cursorAdvances("generation:12","new-process:0"),true);
});

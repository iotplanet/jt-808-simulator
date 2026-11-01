import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createDesktopAdapter, createWebAdapter } from "../src/adapters.ts";
const contract = JSON.parse(await readFile(new URL("../../../examples/contracts/host.json", import.meta.url)));
for (const kind of ["desktop", "web"]) test(`${kind}: shared operations, errors and events preserve the same contract`, async () => {
  let request; let listener;
  const operation = async (name, input) => { request = { operation: name, input }; return { phone: input.message.header.phoneNumber }; };
  const storage = new Map();
  const adapter = kind === "desktop" ? createDesktopAdapter({
    invoke: async (name, args) => {
      if (name === "host_subscribe") return;
      return operation(args.request.operation, args.request.input);
    }, listen: async (_, callback) => { listener = callback; return () => {}; }, openFile: async () => null, saveFile: async () => {},
  }) : createWebAdapter({ request: operation, events: (_, callback) => { listener = callback; return () => {}; }, openFile: async () => null, saveFile: async () => {}, storage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) } });
  const output = await adapter.call(contract.request.operation, contract.request.input);
  assert.deepEqual(request, contract.request); assert.equal(output.phone, "00000000000000000001");
  let observed; const stop = adapter.subscribe("generation-1:3", event => observed = event, assert.fail);
  await new Promise(resolve => setTimeout(resolve, 0)); listener(contract.event); assert.deepEqual(observed, contract.event); stop();
  const failure = kind === "desktop" ? createDesktopAdapter({ invoke: async () => { throw contract.error; } }) : createWebAdapter({ request: async () => { throw contract.error; } });
  await assert.rejects(failure.call("codecDecode", { hex: "7E00017E" }), error => { assert.deepEqual(error.detail, contract.error); return true; });
});

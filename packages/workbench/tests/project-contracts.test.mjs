import { readFile } from "node:fs/promises";
import { test } from "node:test";
import assert from "node:assert/strict";

const fixture = JSON.parse(await readFile(new URL("../../../examples/contracts/projects.json", import.meta.url)));
test("shared project fixture retains phone text, exact resources and distinct run identity", () => {
  const { project, document, group, session } = fixture;
  assert.deepEqual(project.revision.config, document.config);
  assert.equal(document.config.profile.groups[0].range.start, "00000000000000000001");
  assert.equal(document.config.profile.generation.seed, "18446744073709551615");
  assert.match(document.config.resources["scene.json"], /18446744073709551615/);
  assert.equal(project.summary.activeRun.projectId, project.summary.id);
  assert.equal(group.members[0].runId, project.summary.activeRun.id);
  assert.notEqual(session.user.id, project.summary.id);
  assert.deepEqual(document.config.execution.duration, {mode:"continuous"});
  assert.equal(project.summary.autoRunOnHostStart, false);
  for (const key of ["ownerId", "userId", "session", "activeRun", "desiredState"]) assert.equal(key in document, false);
});

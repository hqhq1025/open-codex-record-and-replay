import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const evidencePath = new URL("../evidence/current/static.json", import.meta.url);

test("static evidence identifies the Record & Replay components", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.equal(evidence.artifacts.recordAndReplayPlugin.name, "record-and-replay");
  for (const symbol of [
    "EventStreamRecorder",
    "EventStreamService",
    "EventStreamMCPServer",
    "EventStreamCodexEvaluator",
  ]) {
    assert.equal(evidence.staticContract.symbols[symbol], true, symbol);
  }
  assert.equal(evidence.staticContract.strings["create-replay-skill"], true);
  assert.equal(evidence.staticContract.strings["record-and-replay-skill.md"], true);
});

test("official skill contract requires the three event-stream tools", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.deepEqual(evidence.staticContract.skillInstructions, {
    mentionsStart: true,
    mentionsStatus: true,
    mentionsStop: true,
    readsMetadataPath: true,
    readsEventsPath: true,
    requiresSkillCreator: true,
    treatsEventsAsPrimaryEvidence: true,
  });
});


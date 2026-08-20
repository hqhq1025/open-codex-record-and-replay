import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const evidencePath = new URL(
  "../evidence/current/elicitation.json",
  import.meta.url,
);

test("start requires explicit Record & Replay elicitation", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.equal(evidence.elicitation.method, "elicitation/create");
  assert.equal(
    evidence.elicitation.meta.codex_approval_kind,
    "mcp_tool_call",
  );
  assert.equal(evidence.elicitation.meta.connector_id, "record-and-replay");
  assert.equal(evidence.elicitation.meta.connector_name, "Record & Replay");
  assert.match(evidence.elicitation.message, /record your actions/u);
  assert.deepEqual(evidence.elicitation.requestedSchema, {
    properties: {},
    type: "object",
  });
  assert.equal(evidence.statusAfterDecline.isRecording, false);
});


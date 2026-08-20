import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const evidencePath = new URL("../evidence/current/mcp.json", import.meta.url);

test("official MCP exposes exactly the Record & Replay lifecycle tools", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.equal(evidence.serverInfo.name, "Record & Replay");
  assert.deepEqual(
    evidence.tools.map((tool) => tool.name),
    ["event_stream_start", "event_stream_status", "event_stream_stop"],
  );
  assert.equal(evidence.status.maxDurationSeconds, 1800);
  assert.equal(typeof evidence.status.isRecording, "boolean");
});


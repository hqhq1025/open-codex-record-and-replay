import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("official lifecycle reuses active sessions and supports cancel reason", async () => {
  const regular = JSON.parse(
    await readFile(
      new URL("../evidence/current/official-fixture-smoke.json", import.meta.url),
      "utf8",
    ),
  );
  const cancelled = JSON.parse(
    await readFile(
      new URL("../evidence/current/official-cancel-smoke.json", import.meta.url),
      "utf8",
    ),
  );
  assert.equal(regular.elicitationCount, 1);
  assert.equal(regular.repeatedStartSameSession, true);
  assert.equal(regular.endReason, "tool_stopped");
  assert.equal(cancelled.stopTransport, "native-ipc");
  assert.equal(cancelled.endReason, "recording_controls_cancelled");
});

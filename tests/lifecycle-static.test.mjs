import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const evidencePath = new URL(
  "../evidence/current/lifecycle.json",
  import.meta.url,
);

test("official lifecycle has bounded recording and complete end reasons", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.equal(evidence.maximumDuration.seconds, 1800);
  assert.ok(Object.values(evidence.endReasons).every(Boolean));
  assert.equal(evidence.autoStop.reasonCase, 4);
  assert.equal(evidence.autoStop.reasonRawValue, "max_duration");
  assert.equal(evidence.autoStop.dynamicallyWaitedFullDuration, false);
});

test("official stop tears down both background tasks", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.deepEqual(evidence.tasks, {
    autoStopTaskField: true,
    recordProcessingTaskField: true,
    stopCancelsAutoStopTask: true,
    stopCancelsRecordProcessingTask: true,
  });
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const evidencePath = new URL(
  "../evidence/current/native-ipc.json",
  import.meta.url,
);

test("native IPC exposes the EventStream status request", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.match(evidence.apiVersion, /^CodexComputerUseIPC-\d+$/u);
  assert.equal(
    evidence.requestType,
    "ComputerUseIPCEventStreamStatusRequest",
  );
  assert.deepEqual(evidence.framing, {
    lengthPrefix: "uint32-le",
    encoding: "utf8-json-rpc-2.0",
    maxFrameBytes: 8 * 1024 * 1024,
  });
  assert.equal(evidence.status.maxDurationSeconds, 1800);
  assert.equal(typeof evidence.status.isRecording, "boolean");
});

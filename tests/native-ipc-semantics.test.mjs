import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const evidencePath = new URL(
  "../evidence/current/native-ipc-semantics.json",
  import.meta.url,
);
const handlersPath = new URL(
  "../evidence/current/ipc-handlers.json",
  import.meta.url,
);

test("official native IPC enforces deadlines and API versions", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.equal(
    evidence.validPing.serverApiVersion,
    "CodexComputerUseIPC-3",
  );
  assert.equal(typeof evidence.validStatus.isRecording, "boolean");
  assert.match(evidence.expiredDeadline.message, /deadline/u);
  assert.match(evidence.mismatchedVersion.message, /version|socket/u);
});

test("EventStream handlers use telemetry thread context only for start", async () => {
  const evidence = JSON.parse(await readFile(handlersPath, "utf8"));
  assert.deepEqual(evidence.handlerCalls, {
    startCallsTelemetrySnapshot: true,
    startCallsServiceStart: true,
    statusCallsServiceStatus: true,
    stopCallsServiceStop: true,
    statusCallsTelemetrySnapshot: false,
    stopCallsTelemetrySnapshot: false,
  });
  assert.deepEqual(evidence.interpretation, {
    commonRequestWrapperSymbolPresent: true,
    startUsesTelemetryThreadContext: true,
    statusUsesTelemetryThreadContext: false,
    stopUsesTelemetryThreadContext: false,
    senderContextUsedByEventStreamBusinessLogic: false,
  });
});

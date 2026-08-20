import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const evidencePath = new URL("../evidence/current/evaluator.json", import.meta.url);

test("evaluator uses the Codex app-server model and turn protocol", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.deepEqual(evidence.listModelsContract, {
    endpoint: "model/list",
    request: {
      includeHidden: true,
      limit: true,
      observedLimit: 100,
    },
    responseFields: {
      model: true,
      displayName: true,
      isDefault: true,
      hidden: true,
    },
  });
  assert.deepEqual(evidence.runContract.appServerMethods, {
    threadStart: true,
    turnStart: true,
    turnCompleted: true,
  });
  assert.deepEqual(evidence.runContract.runtimePolicy, {
    approvalPolicy: "never",
    sandbox: "workspace-write",
    ephemeral: true,
    timeoutInjected: true,
  });
});

test("official evaluator has no exposed Record & Replay request surface", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.deepEqual(evidence.exposureBoundary, {
    nativeIPCRequestTypePresent: false,
    mcpEvaluatorToolPresent: false,
    officialRunDynamicallyInvoked: false,
  });
});

test("evaluator result and prompt contracts are present", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.deepEqual(evidence.runContract.resultFields, {
    threadID: true,
    turnID: true,
    response: true,
  });
  assert.equal(evidence.runContract.acceptsOptionalModel, true);
  assert.equal(evidence.runContract.acceptsAsyncProgress, true);
  assert.equal(evidence.runContract.streamedNotification, true);
  assert.equal(evidence.promptLibrary.outputFiles.replaySkill, true);
  for (const present of Object.values(evidence.promptLibrary.ids)) {
    assert.equal(present, true);
  }
  for (const present of Object.values(evidence.errors)) {
    assert.equal(present, true);
  }
});

test("Skysight memgen configuration is excluded from Record & Replay", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.equal(evidence.ownershipBoundary.eventStreamEvaluatorType, true);
  assert.equal(evidence.ownershipBoundary.skysightMemoryPipelineType, true);
  for (const present of Object.values(
    evidence.ownershipBoundary.historyOnlyConfigMarkers,
  )) {
    assert.equal(present, true);
  }
  assert.match(
    evidence.ownershipBoundary.conclusion,
    /not EventStreamCodexEvaluator/u,
  );
});

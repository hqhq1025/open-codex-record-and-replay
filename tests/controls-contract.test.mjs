import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const evidencePath = new URL("../evidence/current/controls.json", import.meta.url);

test("recording controls expose non-activating draggable overlay actions", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.equal(evidence.overlay.panel, true);
  assert.equal(evidence.overlay.canBecomeKeyWindow, false);
  assert.equal(evidence.overlay.canBecomeMainWindow, false);
  for (const field of [
    "stopButton",
    "discardButton",
    "dragHandle",
    "timer",
    "startedAt",
    "hasBeenDragged",
    "screenParametersObserver",
    "panelWillMoveObserver",
  ]) {
    assert.equal(evidence.overlay[field], true, field);
  }
});

test("stop, discard and warning contracts are present", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  for (const present of Object.values(evidence.actions)) {
    assert.equal(present, true);
  }
  for (const present of Object.values(evidence.warnings)) {
    assert.equal(present, true);
  }
  for (const present of Object.values(evidence.notifications)) {
    assert.equal(present, true);
  }
});

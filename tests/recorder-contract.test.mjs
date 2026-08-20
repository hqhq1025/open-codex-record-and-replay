import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const evidencePath = new URL("../evidence/current/recorder.json", import.meta.url);

test("recorder evidence contains the complete top-level event schema", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.deepEqual(Object.keys(evidence.schema.record), [
    "id",
    "timestamp",
    "kind",
    "app",
    "window",
    "mouse",
    "keyboard",
    "selection",
    "ax",
    "diagnostic",
  ]);
  for (const type of Object.values(evidence.schema)) {
    for (const present of Object.values(type)) assert.equal(present, true);
  }
  for (const present of Object.values(evidence.eventKinds)) {
    assert.equal(present, true);
  }
});

test("recorder has buffered AX, text, terminal, mouse and URL mechanics", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  for (const present of Object.values(evidence.mechanics)) {
    assert.equal(present, true);
  }
  assert.deepEqual(evidence.axTreeModes, {
    fullTree: true,
    diffFromPrevious: true,
  });
});

test("privacy contract includes suppression, URL policy and redaction", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.equal(evidence.privacy.secureInputField, true);
  assert.equal(evidence.privacy.suppressedChannel, true);
  assert.equal(evidence.privacy.urlPolicyFilter, true);
  assert.equal(evidence.privacy.blockedCaptureContext, true);
  assert.equal(evidence.privacy.warningUI, true);
  for (const present of Object.values(evidence.privacy.redactionPlaceholders)) {
    assert.equal(present, true);
  }
});

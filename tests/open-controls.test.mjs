import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";

const controlsPath = new URL(
  "../native/Sources/RecordReplayNative/RecordingControls.swift",
  import.meta.url,
);

test("open native recorder includes synchronized overlay and menu controls", async () => {
  const source = await readFile(controlsPath, "utf8");
  for (const marker of [
    ".nonactivatingPanel",
    "override var canBecomeKey: Bool { false }",
    "override var canBecomeMain: Bool { false }",
    "NSStatusBar.system.statusItem",
    "Stop Recording",
    "Discard Recording",
    "Discard this recording?",
    "isMovableByWindowBackground",
    "didChangeScreenParametersNotification",
  ]) {
    assert.ok(source.includes(marker), marker);
  }
});

const smokeEvidencePath = new URL(
  "../evidence/current/open-controls-smoke.json",
  import.meta.url,
);

test("open controls stop and discard terminate the native recorder", {
  skip: !existsSync(smokeEvidencePath),
}, async () => {
  const evidence = JSON.parse(
    await readFile(smokeEvidencePath, "utf8"),
  );
  assert.equal(evidence.rawEventsRetained, false);
  assert.equal(evidence.stop.control, "recording_controls_stopped");
  assert.equal(evidence.stop.exited, true);
  assert.equal(evidence.discard.control, "recording_controls_cancelled");
  assert.equal(evidence.discard.exited, true);
});

import assert from "node:assert/strict";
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

#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const root = path.resolve(new URL("..", import.meta.url).pathname);
const binary =
  process.env.SKY_COMPUTER_USE_SERVICE ??
  path.join(
    os.homedir(),
    ".codex",
    "computer-use",
    "Codex Computer Use.app",
    "Contents",
    "MacOS",
    "SkyComputerUseService",
  );
const outputPath =
  argumentValue("--out") ??
  path.join(root, "evidence", "current", "controls.json");

const symbols = command(
  "/bin/zsh",
  [
    "-lc",
    `nm -arch arm64 -nm ${quote(binary)} 2>/dev/null | xcrun swift-demangle --compact`,
  ],
  90_000,
);
const strings = command("/usr/bin/strings", ["-a", binary], 30_000);
const panelKey = symbolAddress(
  "RecordAndReplayOverlayPanel",
  "canBecomeKeyWindow",
);
const panelMain = symbolAddress(
  "RecordAndReplayOverlayPanel",
  "canBecomeMainWindow",
);
const panelBehavior = disassemble(panelKey, panelMain + 8);

const evidence = {
  schemaVersion: 1,
  collectedAt: new Date().toISOString(),
  executableSha256: sha256(binary),
  overlay: {
    panel: symbols.includes("RecordAndReplayOverlayPanel"),
    containerView: symbols.includes("RecordAndReplayOverlayContainerView"),
    contentView: symbols.includes("RecordAndReplayOverlayContentView"),
    stopButton: symbols.includes("RecordAndReplayStopButton"),
    discardButton: symbols.includes("RecordAndReplayDiscardButton"),
    dragHandle: symbols.includes("RecordAndReplayDragHandleView"),
    timer: symbols.includes('RecordAndReplayOverlayController with unmangled suffix ".timer"'),
    startedAt: symbols.includes('RecordAndReplayOverlayController with unmangled suffix ".startedAt"'),
    hasBeenDragged: symbols.includes(
      'RecordAndReplayOverlayController with unmangled suffix ".hasBeenDragged"',
    ),
    screenParametersObserver: symbols.includes(
      'RecordAndReplayOverlayController with unmangled suffix ".screenParametersObserver"',
    ),
    panelWillMoveObserver: symbols.includes(
      'RecordAndReplayOverlayController with unmangled suffix ".panelWillMoveObserver"',
    ),
    canBecomeKeyWindow: !returnsFalse(panelBehavior, panelKey),
    canBecomeMainWindow: !returnsFalse(panelBehavior, panelMain),
    accessibilityLabel: strings.includes(
      "Record & Replay Recording Controls",
    ),
    moveAccessibilityLabel: strings.includes(
      "Move Record & Replay recording controls",
    ),
  },
  statusItem: {
    controller: symbols.includes(
      "RecordAndReplayRecordingControlsController",
    ),
    statusItem: symbols.includes(
      'RecordAndReplayRecordingControlsController with unmangled suffix ".statusItem"',
    ),
    menu: symbols.includes(
      'RecordAndReplayRecordingControlsController with unmangled suffix ".statusItemMenu"',
    ),
    menuOpenCloseCallbacks:
      symbols.includes("menuWillOpen:") && symbols.includes("menuDidClose:"),
    announcement: strings.includes(
      "Record & Replay is recording your actions",
    ),
  },
  actions: {
    overlayStop: symbols.includes(
      "RecordAndReplayOverlayContentView",
    ) && symbols.includes("stopButtonPressed:"),
    overlayDiscard: symbols.includes(
      "RecordAndReplayOverlayContentView",
    ) && symbols.includes("discardButtonPressed:"),
    menuStop: symbols.includes("stopMenuItemClicked:"),
    menuDiscard: symbols.includes("discardMenuItemClicked:"),
    discardConfirmation:
      strings.includes("Are you sure you want to discard this recording?") &&
      strings.includes("You can") &&
      strings.includes("t undo this action."),
    stoppedReason: strings.includes("recording_controls_stopped"),
    cancelledReason: strings.includes("recording_controls_cancelled"),
    doneFeedback: strings.includes("I'm done recording."),
    cancelledFeedback: strings.includes("I've cancelled recording."),
    commonBooleanEndHandler:
      symbols.includes("stopMenuItemClicked:") &&
      symbols.includes("discardMenuItemClicked:"),
  },
  warnings: {
    popoverController: symbols.includes(
      "RecordAndReplayWarningPopoverController",
    ),
    viewController: symbols.includes("RecordAndReplayWarningViewController"),
    currentWarning: symbols.includes(
      'RecordAndReplayWarningPopoverController with unmangled suffix ".currentWarning"',
    ),
    dismissedWarningIDs: symbols.includes(
      'RecordAndReplayWarningPopoverController with unmangled suffix ".dismissedWarningIDs"',
    ),
    blockedAppMessage:
      strings.includes("Recording Disallowed on ") &&
      strings.includes(" will be excluded from the recording."),
    warningIcon: strings.includes("exclamationmark.triangle.fill"),
  },
  notifications: {
    recordingState: symbols.includes(
      "eventStreamServiceRecordingStateDidChange",
    ),
    observedApplications: symbols.includes(
      "eventStreamServiceObservedApplicationsDidChange",
    ),
    urlPolicyState: symbols.includes(
      "eventStreamServiceURLPolicyStateDidChange",
    ),
  },
};

await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
console.log(outputPath);

function symbolAddress(...needles) {
  const line = symbols
    .split(/\r?\n/u)
    .find((candidate) => needles.every((needle) => candidate.includes(needle)));
  if (!line) throw new Error(`Missing symbol: ${needles.join(" ")}`);
  return Number.parseInt(line.slice(0, 16), 16);
}

function disassemble(start, end) {
  return command(
    "/usr/bin/xcrun",
    [
      "llvm-objdump",
      "--disassemble",
      `--start-address=0x${start.toString(16)}`,
      `--stop-address=0x${end.toString(16)}`,
      binary,
    ],
    30_000,
  );
}

function returnsFalse(disassembly, address) {
  const start = address.toString(16);
  return new RegExp(`${start}:.*mov\\s+w0,\\s+#0x0`, "u").test(disassembly);
}

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function sha256(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function command(executable, args, timeout) {
  return execFileSync(executable, args, {
    encoding: "utf8",
    timeout,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

function quote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const projectRoot = path.resolve(new URL("..", import.meta.url).pathname);
const serviceBinary =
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
  path.join(projectRoot, "evidence", "current", "recorder.json");

const symbols = command(
  "/bin/zsh",
  [
    "-lc",
    `nm -arch arm64 -nm ${shellQuote(serviceBinary)} 2>/dev/null | xcrun swift-demangle --compact`,
  ],
  90_000,
);
const strings = command("/usr/bin/strings", ["-a", serviceBinary], 30_000);

const schema = {
  record: fieldsFromInitializer(
    "EventStreamRecord.init(",
    [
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
    ],
  ),
  app: fieldsFromInitializer(
    "EventStreamApp.init(",
    ["name", "secureInput", "processIdentifier", "bundleIdentifier"],
  ),
  window: fieldsFromInitializer(
    "EventStreamWindow.init(",
    ["title", "url", "windowID"],
  ),
  mouse: fieldsFromInitializer(
    "EventStreamMouseInteraction.init(",
    ["button", "clickCount", "modifiers", "target", "origin", "destination"],
  ),
  dragEndpoint: fieldsFromInitializer(
    "EventStreamMouseInteractionDragEndpoint.init(",
    ["app", "window", "element"],
  ),
  keyboard: fieldsFromInitializer(
    "EventStreamKeyboardInteraction.init(",
    ["text", "keyEquivalent", "modifiers", "target"],
  ),
  selection: fieldsFromInitializer(
    "EventStreamSelection.init(",
    ["target", "selectedText", "selectedRange", "selectedItems"],
  ),
  ax: fieldsFromInitializer(
    "EventStreamAXTree.init(",
    ["mode", "text"],
  ),
  diagnostic: propertyFields("EventStreamDiagnostic", ["message"]),
  metadata: fieldsFromInitializer(
    "EventStreamMetadata.init(",
    [
      "id",
      "eventsPath",
      "startedAt",
      "endedAt",
      "endReason",
      "eventCount",
      "suppressedEventCount",
    ],
  ),
};

const eventKinds = [
  "session.started",
  "session.ended",
  "window.changed",
  "mouse.click",
  "mouse.context_menu",
  "mouse.drag",
  "keyboard.text_input",
  "keyboard.submit",
  "keyboard.shortcut",
  "terminal.value_changed",
  "selection.changed",
  "debug.error",
];

const evidence = {
  schemaVersion: 1,
  collectedAt: new Date().toISOString(),
  executableSha256: sha256(serviceBinary),
  eventKinds: Object.fromEntries(
    eventKinds.map((kind) => [kind, strings.includes(kind)]),
  ),
  schema,
  axTreeModes: {
    fullTree: strings.includes("fullTree"),
    diffFromPrevious: strings.includes("diffFromPrevious"),
  },
  mechanics: {
    eventTap: symbols.includes("EventStreamRecorder.(_eventTap"),
    frontmostApplicationObserver: symbols.includes(
      "EventStreamRecorder.(_frontmostAppObserver",
    ),
    axNotificationObserver: symbols.includes(
      "EventStreamRecorder.(_axObserver",
    ),
    previousWindowRevision: symbols.includes(
      "EventStreamRecorder.(_previousWindowRevision",
    ),
    latestURLByWindowID: symbols.includes(
      "EventStreamRecorder.(latestURLByWindowID",
    ),
    mouseDownState: symbols.includes("EventStreamRecorder.(_mouseDown"),
    textBuffer: symbols.includes("EventStreamRecorder.(textBuffer"),
    terminalValueBuffer: symbols.includes(
      "EventStreamRecorder.(terminalValueChangedBuffer",
    ),
    pendingAXNotifications: symbols.includes(
      "EventStreamRecorder.(pendingAXNotificationRecords",
    ),
    layoutFlushTask: symbols.includes(
      "EventStreamRecorder.(_layoutFlushTask",
    ),
    flushPendingRecords: symbols.includes(
      "EventStreamRecorder.flushPendingRecords()",
    ),
  },
  storage: {
    files: {
      events: strings.includes("events.jsonl"),
      metadata:
        strings.includes("session.json") || strings.includes("metadata.json"),
      suppressed: strings.includes("suppressed.jsonl"),
    },
    append: symbols.includes(
      "EventStreamJSONLWriter.append(ComputerUse.EventStreamRecord)",
    ),
    appendSuppressed: symbols.includes(
      "EventStreamJSONLWriter.appendSuppressed(ComputerUse.EventStreamRecord)",
    ),
    close: symbols.includes("EventStreamJSONLWriter.close()"),
  },
  lifecycle: {
    serviceStart: symbols.includes("EventStreamService.start(originatingThreadID:"),
    serviceStatus: symbols.includes("EventStreamService.status()"),
    serviceStop: symbols.includes("EventStreamService.stop(reason:"),
    autoStopTask: symbols.includes("EventStreamService.(autoStopTask"),
    oneSharedService: symbols.includes("static ComputerUse.EventStreamService.shared"),
    maxDurationSeconds: 1800,
    recorderBoundaryRecord: symbols.includes(
      "EventStreamRecorder.makeSessionBoundaryRecord(kind:",
    ),
    recorderStopCanEmitSessionEnded: symbols.includes(
      "EventStreamRecorder.stop(emitSessionEnded:",
    ),
  },
  privacy: {
    secureInputField: schema.app.secureInput === true,
    suppressedChannel:
      symbols.includes("onSuppressedRecordStored") &&
      symbols.includes("appendSuppressed"),
    urlPolicyFilter: strings.includes("EventStreamURLPolicyRecordFilter"),
    blockedCaptureContext: symbols.includes("EventStreamBlockedCaptureContext"),
    privateBrowsingObservation: strings.includes("observe_private_browsing"),
    privateBrowsingExcludedState: strings.includes("privateBrowsingExcluded"),
    warningUI:
      strings.includes("Recording Disallowed on ") &&
      strings.includes(" will be excluded from the recording."),
    redactionPlaceholders: {
      creditCard: strings.includes("[REDACTED_CREDIT_CARD]"),
      apiKey: strings.includes("[REDACTED_API_KEY]"),
      awsAccessKey: strings.includes("[REDACTED_AWS_ACCESS_KEY]"),
      bearerToken: strings.includes("[REDACTED_BEARER_TOKEN]"),
      secret: strings.includes("[REDACTED_SECRET]"),
    },
    sensitiveKeyNames: ["token", "secret", "password", "api-key", "apikey"].filter(
      (value) => strings.split(/\r?\n/u).includes(value),
    ),
  },
  controls: {
    statusItemMenu: symbols.includes(
      "RecordAndReplayRecordingControlsController.showStatusItemMenu:",
    ),
    stopAction: symbols.includes(
      "RecordAndReplayRecordingControlsController.stopMenuItemClicked:",
    ),
    discardAction: symbols.includes(
      "RecordAndReplayRecordingControlsController.discardMenuItemClicked:",
    ),
    recordingAnnouncement: strings.includes(
      "Record & Replay is recording your actions",
    ),
  },
};

await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
console.log(outputPath);

function fieldsFromInitializer(typeNeedle, expectedFields) {
  const signature = symbols
    .split(/\r?\n/u)
    .find((line) => line.includes(typeNeedle));
  if (!signature) {
    throw new Error(`Initializer symbol not found: ${typeNeedle}`);
  }
  return Object.fromEntries(
    expectedFields.map((field) => [
      field,
      new RegExp(`(?:\\(|, )${field}:`, "u").test(signature),
    ]),
  );
}

function propertyFields(typeName, expectedFields) {
  return Object.fromEntries(
    expectedFields.map((field) => [
      field,
      symbols.includes(`${typeName}.${field}.getter`),
    ]),
  );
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

function shellQuote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

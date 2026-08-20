#!/usr/bin/env node

import { execFile, spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";

const root = path.resolve(new URL("..", import.meta.url).pathname);
const app = path.join(root, "dist", "Record Replay Fixture.app");
const recorderPath = path.join(
  root,
  "native",
  ".build",
  "debug",
  "record-replay-native",
);
const driverPath = path.join(
  app,
  "Contents",
  "MacOS",
  "Record Replay Fixture Driver",
);
const outputPath =
  argumentValue("--out") ??
  path.join(root, "evidence", "current", "open-fixture-smoke.json");

let recorder = null;
try {
  await execute(driverPath, ["--quit"], true);
  await delay(500);
  await execute("/usr/bin/open", [app]);
  await delay(2000);

  recorder = spawn(recorderPath, [], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const events = [];
  let stderr = "";
  const lines = readline.createInterface({ input: recorder.stdout });
  lines.on("line", (line) => events.push(JSON.parse(line)));
  recorder.stderr.on("data", (chunk) => {
    stderr += chunk.toString("utf8");
  });
  await delay(1000);
  if (recorder.exitCode != null) {
    throw new Error(stderr.trim() || `Recorder exited: ${recorder.exitCode}`);
  }

  await execute(driverPath, []);
  await delay(1000);
  await stopRecorder(recorder);
  recorder = null;
  lines.close();

  const fixture = events.filter(
    (event) =>
      event.app?.bundleIdentifier === "org.openrecordreplay.fixture",
  );
  const summary = {
    schemaVersion: 1,
    collectedAt: new Date().toISOString(),
    recorderExitErrors: stderr.trim() || null,
    totalEventCount: events.length,
    fixtureEventCount: fixture.length,
    bundleCounts: Object.fromEntries(
      Object.entries(
        events.reduce((counts, event) => {
          const bundle = event.app?.bundleIdentifier ?? "(none)";
          counts[bundle] = (counts[bundle] ?? 0) + 1;
          return counts;
        }, {}),
      ).sort(([left], [right]) => left.localeCompare(right)),
    ),
    kinds: [...new Set(fixture.map((event) => event.kind))],
    secureInputEventCount: fixture.filter(
      (event) => event.app?.secureInput === true,
    ).length,
    secureInputContainsFixtureValue: fixture.some(
      (event) =>
        event.app?.secureInput === true &&
        JSON.stringify(event).includes("fixture-only-secret"),
    ),
    secureInputPayloadPresence: {
      keyboardText: fixture.some(
        (event) =>
          event.app?.secureInput === true &&
          typeof event.keyboard?.text === "string",
      ),
      selectionText: fixture.some(
        (event) =>
          event.app?.secureInput === true &&
          typeof event.selection?.selectedText === "string",
      ),
      axText: fixture.some(
        (event) =>
          event.app?.secureInput === true &&
          typeof event.ax?.text === "string",
      ),
    },
    fieldPresence: Object.fromEntries(
      ["app", "window", "mouse", "keyboard", "selection", "ax", "diagnostic"].map(
        (key) => [key, fixture.some((event) => event[key] !== undefined)],
      ),
    ),
  };
  await writeFile(outputPath, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
  console.log(JSON.stringify(summary, null, 2));
} finally {
  if (recorder && recorder.exitCode == null) {
    await stopRecorder(recorder);
  }
  await execute(driverPath, ["--quit"], true);
}

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function execute(executable, args, ignoreFailure = false) {
  return new Promise((resolve, reject) => {
    execFile(executable, args, (error, stdout, stderr) => {
      if (error && !ignoreFailure) {
        reject(new Error(stderr.trim() || error.message));
      } else {
        resolve({ stdout, stderr });
      }
    });
  });
}

function onceClose(child) {
  if (child.exitCode != null) return Promise.resolve(child.exitCode);
  return new Promise((resolve) => child.once("close", resolve));
}

async function stopRecorder(child) {
  if (child.exitCode != null) return;
  child.kill("SIGINT");
  await Promise.race([
    onceClose(child),
    delay(750).then(() => {
      if (child.exitCode == null) child.kill("SIGTERM");
      return onceClose(child);
    }),
  ]);
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

#!/usr/bin/env node

import { execFile, spawn } from "node:child_process";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";

const root = path.resolve(new URL("..", import.meta.url).pathname);
const recorder = path.join(
  root,
  "native",
  ".build",
  "debug",
  "record-replay-native",
);
const driver = path.join(
  root,
  "dist",
  "Record Replay Fixture.app",
  "Contents",
  "MacOS",
  "Record Replay Fixture Driver",
);
const outputPath = path.join(
  root,
  "evidence",
  "current",
  "open-controls-smoke.json",
);

const stop = await runScenario("stop", "recording_controls_stopped");
const discard = await runScenario(
  "discard",
  "recording_controls_cancelled",
);
const evidence = {
  schemaVersion: 1,
  collectedAt: new Date().toISOString(),
  semanticAXDriver: true,
  rawEventsRetained: false,
  stop,
  discard,
};
await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
console.log(JSON.stringify(evidence, null, 2));

async function runScenario(action, expectedControl) {
  const child = spawn(recorder, [], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  const lines = readline.createInterface({ input: child.stdout });
  let control = null;
  let stderr = "";
  lines.on("line", (line) => {
    const event = JSON.parse(line);
    if (typeof event.control === "string") control = event.control;
  });
  child.stderr.on("data", (chunk) => {
    stderr += chunk.toString("utf8");
  });
  try {
    await delay(1000);
    if (child.exitCode != null) {
      throw new Error(stderr.trim() || `Recorder exited: ${child.exitCode}`);
    }
    await pressControlWhenReady(child, action);
    const exitCode = await Promise.race([
      onceClose(child),
      delay(5000).then(() => {
        throw new Error(`Recorder did not exit after ${action}.`);
      }),
    ]);
    if (control !== expectedControl) {
      throw new Error(
        `Unexpected ${action} control: ${control ?? "(missing)"}`,
      );
    }
    return {
      control,
      exitCode,
      exited: true,
      stderr: stderr.trim() || null,
    };
  } finally {
    lines.close();
    if (child.exitCode == null) child.kill("SIGTERM");
  }
}

async function pressControlWhenReady(child, action) {
  const attempts = 12;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await execute(driver, [
        "--pid",
        String(child.pid),
        "--control-action",
        action,
      ]);
      return;
    } catch (error) {
      const retryable =
        error.message.includes("Missing recording control") ||
        error.message.includes("Could not press recording control");
      if (!retryable || attempt === attempts || child.exitCode != null) {
        throw error;
      }
      await delay(500);
    }
  }
}

function execute(executable, args) {
  return new Promise((resolve, reject) => {
    execFile(executable, args, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message));
      else resolve({ stdout, stderr });
    });
  });
}

function onceClose(child) {
  if (child.exitCode != null) return Promise.resolve(child.exitCode);
  return new Promise((resolve) => child.once("close", resolve));
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

#!/usr/bin/env node

import { execFile, spawn } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const root = path.resolve(new URL("..", import.meta.url).pathname);
const app = path.join(root, "dist", "Record Replay Fixture.app");
const driverPath = path.join(
  app,
  "Contents",
  "MacOS",
  "Record Replay Fixture Driver",
);
const client =
  process.env.SKY_COMPUTER_USE_CLIENT ??
  path.join(
    os.homedir(),
    ".codex",
    "computer-use",
    "Codex Computer Use.app",
    "Contents",
    "SharedSupport",
    "SkyComputerUseClient.app",
    "Contents",
    "MacOS",
    "SkyComputerUseClient",
  );
const outputPath =
  argumentValue("--out") ??
  path.join(root, "evidence", "current", "official-fixture-smoke.json");
const nativeStopReason = argumentValue("--native-stop-reason");

const child = spawn(client, ["event-stream", "mcp"], {
  stdio: ["pipe", "pipe", "pipe"],
});
const lines = readline.createInterface({ input: child.stdout });
const pending = new Map();
let elicitation = null;
let elicitationCount = 0;

lines.on("line", (line) => {
  const message = JSON.parse(line);
  if (message.method === "elicitation/create" && message.id != null) {
    elicitationCount += 1;
    elicitation = {
      message: message.params?.message,
      connectorID: message.params?._meta?.connector_id,
    };
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: message.id,
        result: { action: "accept", content: {} },
      })}\n`,
    );
    return;
  }
  if (message.id == null) return;
  const waiter = pending.get(String(message.id));
  if (!waiter) return;
  pending.delete(String(message.id));
  waiter.resolve(message);
});

let sessionDirectory = null;
let startedByHarness = false;
let stoppedByHarness = false;
try {
  await execute(driverPath, ["--quit"], true);
  await delay(500);
  await execute("/usr/bin/open", [app]);
  await delay(2000);

  await request(1, "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: { elicitation: {} },
    clientInfo: { name: "open-record-replay-parity", version: "0.1.0" },
  });
  notify("notifications/initialized", {});
  const preflight = parseToolResult(
    await request(2, "tools/call", {
      name: "event_stream_status",
      arguments: {},
    }),
  );
  if (preflight.isRecording) {
    throw new Error(
      `Refusing to disturb active official session: ${preflight.sessionID}`,
    );
  }
  const start = await request(3, "tools/call", {
    name: "event_stream_start",
    arguments: {},
  });
  const started = parseToolResult(start);
  if (!started.isRecording) {
    throw new Error("Official Record & Replay did not start recording.");
  }
  if (
    elicitation?.connectorID !== "record-and-replay" ||
    !elicitation.message?.includes("record your actions")
  ) {
    throw new Error("Official start did not use the expected elicitation.");
  }
  startedByHarness = true;
  sessionDirectory = started.sessionDirectoryPath;
  const repeatedStart = parseToolResult(
    await request(4, "tools/call", {
      name: "event_stream_start",
      arguments: {},
    }),
  );
  const repeatedStartSameSession =
    repeatedStart.isRecording === true &&
    repeatedStart.sessionID === started.sessionID;
  if (!repeatedStartSameSession || elicitationCount !== 1) {
    throw new Error("Repeated start did not reuse the active official session.");
  }
  await delay(1000);
  await execute(driverPath, []);
  await delay(1000);

  const stopped = nativeStopReason
    ? await stopThroughNativeIPC(nativeStopReason)
    : parseToolResult(
        await request(5, "tools/call", {
          name: "event_stream_stop",
          arguments: {},
        }),
      );
  stoppedByHarness = true;
  const eventRecords = await readJSONL(stopped.eventsPath);
  const suppressedRecords = stopped.suppressedEventsPath
    ? await readJSONL(stopped.suppressedEventsPath, true)
    : [];
  const fixture = eventRecords.filter(isFixture);
  const suppressedFixture = suppressedRecords.filter(isFixture);
  const summary = {
    schemaVersion: 1,
    collectedAt: new Date().toISOString(),
    elicitation,
    elicitationCount,
    repeatedStartSameSession,
    stopTransport: nativeStopReason ? "native-ipc" : "mcp",
    endReason: stopped.endReason,
    fixtureEventCount: fixture.length,
    suppressedFixtureEventCount: suppressedFixture.length,
    kinds: [...new Set(fixture.map((event) => event.kind))],
    suppressedKinds: [
      ...new Set(suppressedFixture.map((event) => event.kind)),
    ],
    secureInputEventCount: [...fixture, ...suppressedFixture].filter(
      (event) => event.app?.secureInput === true,
    ).length,
    secureInputContainsFixtureValue: [...fixture, ...suppressedFixture].some(
      (event) =>
        event.app?.secureInput === true &&
        JSON.stringify(event).includes("fixture-only-secret"),
    ),
    secureInputPayloadPresence: {
      keyboardText: [...fixture, ...suppressedFixture].some(
        (event) =>
          event.app?.secureInput === true &&
          typeof event.keyboard?.text === "string",
      ),
      selectionText: [...fixture, ...suppressedFixture].some(
        (event) =>
          event.app?.secureInput === true &&
          typeof event.selection?.selectedText === "string",
      ),
      axText: [...fixture, ...suppressedFixture].some(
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
  if (startedByHarness && !stoppedByHarness) {
    try {
      await request(99, "tools/call", {
        name: "event_stream_stop",
        arguments: {},
      });
    } catch {
      // Cleanup continues with the exact session path guard below.
    }
  }
  child.kill("SIGTERM");
  lines.close();
  await execute(driverPath, ["--quit"], true);
  if (sessionDirectory) await deleteOfficialSession(sessionDirectory);
}

function request(id, method, params) {
  const key = String(id);
  const result = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(key);
      reject(new Error(`Official MCP timeout: ${method}`));
    }, 15_000);
    pending.set(key, {
      resolve: (message) => {
        clearTimeout(timer);
        resolve(message);
      },
    });
  });
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  return result;
}

function notify(method, params) {
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method, params })}\n`);
}

function parseToolResult(message) {
  if (message.error) throw new Error(message.error.message);
  const text = message.result?.content?.find((item) => item.type === "text")?.text;
  if (!text) throw new Error("Official MCP returned no text result.");
  return JSON.parse(text);
}

async function readJSONL(filePath, optional = false) {
  try {
    const text = await readFile(filePath, "utf8");
    return text
      .split(/\r?\n/u)
      .filter(Boolean)
      .map(JSON.parse);
  } catch (error) {
    if (optional && error.code === "ENOENT") return [];
    throw error;
  }
}

function isFixture(event) {
  return event.app?.bundleIdentifier === "org.openrecordreplay.fixture";
}

async function deleteOfficialSession(directory) {
  const expectedRoot = path.join(
    os.homedir(),
    "Library",
    "Group Containers",
    "2DC432GLL2.com.openai.sky.CUAService",
    "Library",
    "Caches",
    "ComputerUse",
    "RecordAndReplay",
  );
  const resolved = path.resolve(directory);
  if (
    path.dirname(resolved) !== expectedRoot ||
    !/^[0-9A-Fa-f-]{36}$/u.test(path.basename(resolved))
  ) {
    throw new Error(`Refusing to delete unexpected session path: ${resolved}`);
  }
  await rm(resolved, { recursive: true, force: true });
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

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function stopThroughNativeIPC(reason) {
  const socketPath = path.join(
    os.homedir(),
    "Library",
    "Group Containers",
    "2DC432GLL2.com.openai.sky.CUAService",
    "IPC",
    "computeruse.sock",
  );
  const socket = await new Promise((resolve, reject) => {
    const candidate = net.createConnection(socketPath);
    candidate.once("connect", () => resolve(candidate));
    candidate.once("error", reject);
  });
  try {
    const body = Buffer.from(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "request",
        params: {
          clientApiVersion: "CodexComputerUseIPC-3",
          codexTurnMetadata: null,
          deadlineUnixMilliseconds: Date.now() + 10_000,
          requestType: "ComputerUseIPCEventStreamStopRequest",
          request: { reason },
        },
      }),
      "utf8",
    );
    const frame = Buffer.alloc(4 + body.length);
    frame.writeUInt32LE(body.length, 0);
    body.copy(frame, 4);
    socket.write(frame);
    const message = await readFrame(socket);
    if (message.error) throw new Error(message.error.message);
    return message.result;
  } finally {
    socket.end();
  }
}

function readFrame(socket) {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < 4) return;
      const length = buffer.readUInt32LE(0);
      if (buffer.length < length + 4) return;
      socket.off("data", onData);
      resolve(
        JSON.parse(buffer.subarray(4, length + 4).toString("utf8")),
      );
    };
    socket.on("data", onData);
    socket.once("error", reject);
    socket.once("close", () => {
      if (buffer.length < 4) reject(new Error("Native IPC socket closed."));
    });
  });
}

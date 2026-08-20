#!/usr/bin/env node

import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const root = path.resolve(new URL("..", import.meta.url).pathname);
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
const socketPath =
  process.env.SKY_CUA_SERVICE_NATIVE_PIPE_PATH ??
  path.join(
    os.homedir(),
    "Library",
    "Group Containers",
    "2DC432GLL2.com.openai.sky.CUAService",
    "IPC",
    "computeruse.sock",
  );
const outputPath =
  argumentValue("--out") ??
  path.join(root, "evidence", "current", "native-ipc-semantics.json");

const mcp = spawn(client, ["event-stream", "mcp"], {
  stdio: ["pipe", "pipe", "pipe"],
});
const mcpLines = readline.createInterface({ input: mcp.stdout });
const initialized = new Promise((resolve, reject) => {
  const timer = setTimeout(
    () => reject(new Error("Official MCP initialization timed out.")),
    10_000,
  );
  mcpLines.on("line", (line) => {
    const message = JSON.parse(line);
    if (message.id !== 1) return;
    clearTimeout(timer);
    resolve(message);
  });
});
mcp.stdin.write(
  `${JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "native-ipc-semantics-probe", version: "0.1.0" },
    },
  })}\n`,
);

try {
  await initialized;
  mcp.stdin.write(
    `${JSON.stringify({
      jsonrpc: "2.0",
      method: "notifications/initialized",
      params: {},
    })}\n`,
  );
  await delay(300);

  const validPing = await callOnce(socketPath, "ping", {
    clientApiVersion: "CodexComputerUseIPC-3",
  });
  const validStatus = await callOnce(socketPath, "request", {
    clientApiVersion: "CodexComputerUseIPC-3",
    codexTurnMetadata: null,
    deadlineUnixMilliseconds: Date.now() + 10_000,
    request: {},
    requestType: "ComputerUseIPCEventStreamStatusRequest",
  });
  const expiredDeadline = await captureFailure(() =>
    callOnce(socketPath, "request", {
      clientApiVersion: "CodexComputerUseIPC-3",
      codexTurnMetadata: null,
      deadlineUnixMilliseconds: Date.now() - 1000,
      request: {},
      requestType: "ComputerUseIPCEventStreamStatusRequest",
    }),
  );
  const mismatchedVersion = await captureFailure(() =>
    callOnce(socketPath, "ping", {
      clientApiVersion: "CodexComputerUseIPC-2",
    }),
  );

  const evidence = normalize({
    schemaVersion: 1,
    collectedAt: new Date().toISOString(),
    validPing,
    validStatus,
    expiredDeadline,
    mismatchedVersion,
  });
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  console.log(outputPath);
} finally {
  mcp.kill("SIGTERM");
  mcpLines.close();
}

async function callOnce(target, method, params) {
  const socket = await new Promise((resolve, reject) => {
    const candidate = net.createConnection(target);
    candidate.once("connect", () => resolve(candidate));
    candidate.once("error", reject);
  });
  try {
    const body = Buffer.from(
      JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      "utf8",
    );
    const frame = Buffer.alloc(4 + body.length);
    frame.writeUInt32LE(body.length, 0);
    body.copy(frame, 4);
    socket.write(frame);
    const message = await readFrame(socket);
    if (message.error) {
      const error = new Error(message.error.message);
      error.code = message.error.code;
      throw error;
    }
    return message.result;
  } finally {
    socket.end();
  }
}

function readFrame(socket) {
  return new Promise((resolve, reject) => {
    let buffer = Buffer.alloc(0);
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Native IPC response timed out."));
    }, 10_000);
    const cleanup = () => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
    };
    const onData = (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      if (buffer.length < 4) return;
      const length = buffer.readUInt32LE(0);
      if (buffer.length < length + 4) return;
      cleanup();
      resolve(JSON.parse(buffer.subarray(4, length + 4).toString("utf8")));
    };
    const onError = (error) => {
      cleanup();
      reject(error);
    };
    const onClose = () => {
      cleanup();
      reject(new Error("Native IPC socket closed before a response."));
    };
    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("close", onClose);
  });
}

async function captureFailure(operation) {
  try {
    return { unexpectedlySucceeded: await operation() };
  } catch (error) {
    return {
      code: error.code ?? null,
      message: error.message,
    };
  }
}

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function normalize(value) {
  if (typeof value === "string") {
    return value.replaceAll(os.homedir(), "$HOME");
  }
  if (Array.isArray(value)) return value.map(normalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, normalize(item)]),
  );
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

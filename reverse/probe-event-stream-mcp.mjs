#!/usr/bin/env node

import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const projectRoot = path.resolve(new URL("..", import.meta.url).pathname);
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
  path.join(projectRoot, "evidence", "current", "mcp.json");

const child = spawn(client, ["event-stream", "mcp"], {
  stdio: ["pipe", "pipe", "pipe"],
});
const lines = readline.createInterface({ input: child.stdout });
const pending = new Map();
lines.on("line", (line) => {
  const message = JSON.parse(line);
  if (message.id == null) return;
  const waiter = pending.get(String(message.id));
  if (!waiter) return;
  pending.delete(String(message.id));
  waiter.resolve(message);
});

try {
  const initialize = await request(1, "initialize", {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "open-record-replay-probe", version: "0.1.0" },
  });
  notify("notifications/initialized", {});
  const tools = await request(2, "tools/list", {});
  const status = await request(3, "tools/call", {
    name: "event_stream_status",
    arguments: {},
  });
  const evidence = {
    schemaVersion: 1,
    collectedAt: new Date().toISOString(),
    serverInfo: initialize.result?.serverInfo ?? null,
    protocolVersion: initialize.result?.protocolVersion ?? null,
    tools: tools.result?.tools ?? [],
    status: normalizeObject(parseTextContent(status.result?.content)),
  };
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  console.log(outputPath);
} finally {
  child.kill("SIGTERM");
  lines.close();
}

function request(id, method, params) {
  const key = String(id);
  const result = new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(key);
      reject(new Error(`MCP request timed out: ${method}`));
    }, 10_000);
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

function parseTextContent(content) {
  const text = content?.find((item) => item.type === "text")?.text;
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function normalizeObject(value) {
  if (typeof value === "string") {
    return value.replaceAll(os.homedir(), "$HOME");
  }
  if (Array.isArray(value)) return value.map(normalizeObject);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, normalizeObject(item)]),
  );
}

#!/usr/bin/env node

import net from "node:net";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { mkdir, writeFile } from "node:fs/promises";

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
const apiVersion =
  process.env.SKY_CUA_API_VERSION ?? detectApiVersion(serviceBinary);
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
  path.join(projectRoot, "evidence", "current", "native-ipc.json");

class NativePipeTransport {
  static async connect(target) {
    const socket = await new Promise((resolve, reject) => {
      const candidate = net.createConnection(target);
      candidate.once("connect", () => resolve(candidate));
      candidate.once("error", reject);
    });
    return new NativePipeTransport(socket);
  }

  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.nextId = 1;
    this.pending = new Map();
    this.closing = false;
    socket.on("data", (chunk) => this.receive(chunk));
    socket.on("error", (error) => this.fail(error));
    socket.on("close", () => {
      if (!this.closing) this.fail(new Error("IPC socket closed"));
    });
  }

  call(method, params) {
    const id = this.nextId++;
    const body = Buffer.from(
      JSON.stringify({ id, jsonrpc: "2.0", method, params }),
      "utf8",
    );
    if (body.length > 8 * 1024 * 1024) {
      return Promise.reject(new Error("IPC frame exceeds 8 MiB"));
    }
    const frame = Buffer.alloc(4 + body.length);
    frame.writeUInt32LE(body.length, 0);
    body.copy(frame, 4);
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`IPC request timed out: ${method}`));
      }, 10_000);
      this.pending.set(id, { resolve, reject, timeout });
      this.socket.write(frame);
    });
  }

  receive(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 4) {
      const length = this.buffer.readUInt32LE(0);
      if (length > 8 * 1024 * 1024) {
        this.fail(new Error(`Invalid IPC frame length: ${length}`));
        return;
      }
      if (this.buffer.length < length + 4) return;
      const message = JSON.parse(
        this.buffer.subarray(4, length + 4).toString("utf8"),
      );
      this.buffer = this.buffer.subarray(length + 4);
      const pending = this.pending.get(message.id);
      if (!pending) continue;
      this.pending.delete(message.id);
      clearTimeout(pending.timeout);
      if (message.error) {
        pending.reject(
          new Error(`IPC ${message.error.code}: ${message.error.message}`),
        );
      } else {
        pending.resolve(message.result);
      }
    }
  }

  fail(error) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timeout);
      pending.reject(error);
    }
    this.pending.clear();
  }

  close() {
    this.closing = true;
    this.socket.end();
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

function detectApiVersion(binaryPath) {
  const output = execFileSync("/usr/bin/strings", ["-a", binaryPath], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  const versions = [...output.matchAll(/CodexComputerUseIPC-(\d+)/gu)].map(
    (match) => ({
      number: Number(match[1]),
      value: match[0],
    }),
  );
  if (!versions.length) {
    throw new Error("Could not recover the current native IPC API version.");
  }
  versions.sort((left, right) => right.number - left.number);
  return versions[0].value;
}

const transport = await NativePipeTransport.connect(socketPath);
try {
  const ping = await transport.call("ping", { clientApiVersion: apiVersion });
  const status = await transport.call("request", {
    clientApiVersion: apiVersion,
    codexTurnMetadata: null,
    deadlineUnixMilliseconds: Date.now() + 10_000,
    request: {},
    requestType: "ComputerUseIPCEventStreamStatusRequest",
  });
  const evidence = normalizeObject({
    schemaVersion: 1,
    collectedAt: new Date().toISOString(),
    socketPath,
    apiVersion,
    framing: {
      lengthPrefix: "uint32-le",
      encoding: "utf8-json-rpc-2.0",
      maxFrameBytes: 8 * 1024 * 1024,
    },
    requestType: "ComputerUseIPCEventStreamStatusRequest",
    ping,
    status,
  });
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  console.log(outputPath);
} finally {
  transport.close();
}

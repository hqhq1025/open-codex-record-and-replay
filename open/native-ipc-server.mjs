#!/usr/bin/env node

import { mkdir, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { SessionStore } from "./session-store.mjs";

export const API_VERSION = "CodexComputerUseIPC-3";
const MAX_FRAME_BYTES = 8 * 1024 * 1024;
const FOUNDATION_REFERENCE_UNIX_SECONDS = 978_307_200;

export class NativeIPCServer {
  constructor({
    socketPath = path.join(
      os.tmpdir(),
      "open-codex-record-replay",
      "computeruse.sock",
    ),
    store = new SessionStore(),
  } = {}) {
    this.socketPath = socketPath;
    this.store = store;
    this.server = null;
  }

  async listen() {
    await mkdir(path.dirname(this.socketPath), { recursive: true });
    await rm(this.socketPath, { force: true });
    this.server = net.createServer((socket) => this.accept(socket));
    await new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.socketPath, resolve);
    });
    return this;
  }

  async close() {
    if (this.server) {
      await new Promise((resolve) => this.server.close(resolve));
      this.server = null;
    }
    await rm(this.socketPath, { force: true });
  }

  accept(socket) {
    let buffer = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, chunk]);
      while (buffer.length >= 4) {
        const length = buffer.readUInt32LE(0);
        if (length > MAX_FRAME_BYTES) {
          socket.destroy(new Error("IPC frame exceeds 8 MiB"));
          return;
        }
        if (buffer.length < length + 4) return;
        const message = JSON.parse(
          buffer.subarray(4, length + 4).toString("utf8"),
        );
        buffer = buffer.subarray(length + 4);
        void this.handle(message).then((response) => {
          socket.write(frame(response));
        });
      }
    });
  }

  async handle(message) {
    try {
      if (message.method === "ping") {
        validateVersion(message.params?.clientApiVersion);
        return result(message.id, { serverApiVersion: API_VERSION });
      }
      if (message.method !== "request") {
        return failure(message.id, -32601, "Method not found");
      }
      validateVersion(message.params?.clientApiVersion);
      validateDeadline(message.params?.deadlineUnixMilliseconds);
      const requestType = message.params?.requestType;
      let status;
      if (requestType === "ComputerUseIPCEventStreamStatusRequest") {
        status = this.store.status();
      } else if (requestType === "ComputerUseIPCEventStreamStartRequest") {
        status = await this.store.start();
      } else if (requestType === "ComputerUseIPCEventStreamStopRequest") {
        status = await this.store.stop(
          message.params?.request?.reason ?? "tool_stopped",
        );
      } else {
        return failure(message.id, -32602, `Unknown request type: ${requestType}`);
      }
      return result(message.id, nativeStatus(status));
    } catch (error) {
      return failure(message.id, error.code ?? -32603, error.message);
    }
  }
}

function validateVersion(version) {
  if (version !== API_VERSION) {
    throw new IPCError(
      -10013,
      "The Computer Use server and client have a version mismatch. " +
        "Relaunch the client so it can update to the latest version.",
    );
  }
}

function validateDeadline(deadline) {
  if (!deadline) return;
  if (Date.now() > deadline) {
    throw new IPCError(-32001, "Request deadline exceeded");
  }
}

class IPCError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

function nativeStatus(status) {
  return Object.fromEntries(
    Object.entries({
      ...status,
      startedAt: foundationSeconds(status.startedAt),
      endedAt: foundationSeconds(status.endedAt),
    }).filter(([, value]) => value !== undefined),
  );
}

function foundationSeconds(value) {
  if (!value) return undefined;
  return Date.parse(value) / 1000 - FOUNDATION_REFERENCE_UNIX_SECONDS;
}

function result(id, value) {
  return { jsonrpc: "2.0", id, result: value };
}

function failure(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function frame(message) {
  const body = Buffer.from(JSON.stringify(message), "utf8");
  const output = Buffer.alloc(4 + body.length);
  output.writeUInt32LE(body.length, 0);
  body.copy(output, 4);
  return output;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = await new NativeIPCServer({
    socketPath: process.env.OPEN_RECORD_REPLAY_SOCKET,
  }).listen();
  console.error(server.socketPath);
}

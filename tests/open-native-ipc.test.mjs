import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  API_VERSION,
  NativeIPCServer,
} from "../open/native-ipc-server.mjs";
import { SessionStore } from "../open/session-store.mjs";

test("open native IPC implements v3 ping and EventStream lifecycle requests", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "open-record-ipc-"));
  const socketPath = path.join(root, "computeruse.sock");
  const server = await new NativeIPCServer({
    socketPath,
    store: new SessionStore({
      rootDirectory: path.join(root, "sessions"),
    }),
  }).listen();
  const client = await FramedClient.connect(socketPath);
  try {
    assert.deepEqual(
      await client.call("ping", { clientApiVersion: API_VERSION }),
      { serverApiVersion: API_VERSION },
    );
    const empty = await request(
      client,
      "ComputerUseIPCEventStreamStatusRequest",
    );
    assert.equal(empty.isRecording, false);
    assert.equal(empty.maxDurationSeconds, 1800);

    const started = await request(
      client,
      "ComputerUseIPCEventStreamStartRequest",
    );
    assert.equal(started.isRecording, true);
    assert.equal(typeof started.startedAt, "number");

    const stopped = await request(
      client,
      "ComputerUseIPCEventStreamStopRequest",
      { reason: "tool_stopped" },
    );
    assert.equal(stopped.isRecording, false);
    assert.equal(stopped.endReason, "tool_stopped");
    assert.equal(typeof stopped.endedAt, "number");
  } finally {
    client.close();
    await server.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("open native IPC preserves official deadline and version error codes", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "open-record-ipc-"));
  const socketPath = path.join(root, "computeruse.sock");
  const server = await new NativeIPCServer({ socketPath }).listen();
  const client = await FramedClient.connect(socketPath);
  try {
    await assert.rejects(
      client.call("ping", { clientApiVersion: "CodexComputerUseIPC-2" }),
      (error) => error.code === -10013 && /version mismatch/u.test(error.message),
    );
    await assert.rejects(
      client.call("request", {
        clientApiVersion: API_VERSION,
        deadlineUnixMilliseconds: Date.now() - 1,
        request: {},
        requestType: "ComputerUseIPCEventStreamStatusRequest",
      }),
      (error) => error.code === -32001 && /deadline exceeded/u.test(error.message),
    );
  } finally {
    client.close();
    await server.close();
    await rm(root, { recursive: true, force: true });
  }
});

async function request(client, requestType, requestBody = {}) {
  return client.call("request", {
    clientApiVersion: API_VERSION,
    codexTurnMetadata: null,
    deadlineUnixMilliseconds: Date.now() + 5000,
    request: requestBody,
    requestType,
  });
}

class FramedClient {
  static async connect(socketPath) {
    const socket = await new Promise((resolve, reject) => {
      const candidate = net.createConnection(socketPath);
      candidate.once("connect", () => resolve(candidate));
      candidate.once("error", reject);
    });
    return new FramedClient(socket);
  }

  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.pending = new Map();
    this.nextID = 1;
    socket.on("data", (chunk) => this.receive(chunk));
  }

  call(method, params) {
    const id = this.nextID++;
    const body = Buffer.from(
      JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      "utf8",
    );
    const frame = Buffer.alloc(4 + body.length);
    frame.writeUInt32LE(body.length, 0);
    body.copy(frame, 4);
    const response = new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
    });
    this.socket.write(frame);
    return response;
  }

  receive(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length >= 4) {
      const length = this.buffer.readUInt32LE(0);
      if (this.buffer.length < length + 4) return;
      const message = JSON.parse(
        this.buffer.subarray(4, length + 4).toString("utf8"),
      );
      this.buffer = this.buffer.subarray(length + 4);
      const pending = this.pending.get(message.id);
      this.pending.delete(message.id);
      if (message.error) {
        const error = new Error(message.error.message);
        error.code = message.error.code;
        pending.reject(error);
      } else {
        pending.resolve(message.result);
      }
    }
  }

  close() {
    this.socket.end();
  }
}

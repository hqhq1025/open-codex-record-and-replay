#!/usr/bin/env node

import readline from "node:readline";
import { pathToFileURL } from "node:url";
import { NativeRecorderProcess } from "./native-recorder-process.mjs";
import { SessionStore } from "./session-store.mjs";

export const TOOLS = [
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
      readOnlyHint: false,
    },
    description:
      "Start recording the user's actions for up to 30 minutes. If a recording is already active, return that active session instead of starting another one.",
    inputSchema: {
      additionalProperties: false,
      properties: {},
      type: "object",
    },
    name: "event_stream_start",
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: true,
    },
    description:
      "Get the current or most recent Record & Replay recording status including paths to metadata and events during the recording.",
    inputSchema: {
      additionalProperties: false,
      properties: {},
      type: "object",
    },
    name: "event_stream_status",
  },
  {
    annotations: {
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
      readOnlyHint: false,
    },
    description:
      "Stop the active event stream recording if one is running and return status including paths to metadata and events during the recording.",
    inputSchema: {
      additionalProperties: false,
      properties: {},
      type: "object",
    },
    name: "event_stream_stop",
  },
];

export class RecordReplayMCPServer {
  constructor({
    input = process.stdin,
    output = process.stdout,
    store = new SessionStore(),
  } = {}) {
    this.input = input;
    this.output = output;
    this.store = store;
    this.nextServerRequestId = 10_000;
    this.pending = new Map();
    this.lines = null;
  }

  listen() {
    this.lines = readline.createInterface({ input: this.input });
    this.lines.on("line", (line) => {
      void this.receive(line);
    });
    return this;
  }

  close() {
    this.lines?.close();
  }

  async receive(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      this.sendError(null, -32700, "Parse error");
      return;
    }

    if (message.method) {
      if (message.id == null) return;
      await this.handleRequest(message);
      return;
    }
    if (message.id != null) {
      const pending = this.pending.get(String(message.id));
      if (!pending) return;
      this.pending.delete(String(message.id));
      if (message.error) pending.reject(new Error(message.error.message));
      else pending.resolve(message.result);
    }
  }

  async handleRequest(message) {
    try {
      if (message.method === "initialize") {
        this.sendResult(message.id, {
          capabilities: { tools: {} },
          protocolVersion: "2025-06-18",
          serverInfo: {
            name: "Record & Replay",
            version: "0.1.0-clean-room",
          },
        });
        return;
      }
      if (message.method === "tools/list") {
        this.sendResult(message.id, { tools: TOOLS });
        return;
      }
      if (message.method === "tools/call") {
        this.sendResult(message.id, await this.callTool(message.params ?? {}));
        return;
      }
      this.sendError(message.id, -32601, "Method not found");
    } catch (error) {
      this.sendError(message.id, -32603, error.message);
    }
  }

  async callTool({ name }) {
    if (name === "event_stream_status") {
      return toolResult(this.store.status());
    }
    if (name === "event_stream_stop") {
      return toolResult(await this.store.stop("tool_stopped"));
    }
    if (name !== "event_stream_start") {
      throw new Error(`Unknown tool: ${name}`);
    }
    if (this.store.status().isRecording) {
      return toolResult(this.store.status());
    }

    const approval = await this.request("elicitation/create", {
      _meta: {
        codex_approval_kind: "mcp_tool_call",
        connector_id: "record-and-replay",
        connector_name: "Record & Replay",
        subtitle:
          "ChatGPT will start recording your mouse clicks, text you type, and the content in windows you interact with until you press Stop (up to 30 minutes). You can cancel any time.",
        tool_params: {},
      },
      message: "Allow ChatGPT to record your actions on your Mac?",
      requestedSchema: {
        properties: {},
        type: "object",
      },
    });
    if (approval?.action !== "accept") {
      return {
        content: [
          {
            text: "Record & Replay approval denied via MCP elicitation.",
            type: "text",
          },
        ],
        isError: true,
      };
    }
    return toolResult(await this.store.start());
  }

  request(method, params) {
    const id = this.nextServerRequestId++;
    const result = new Promise((resolve, reject) => {
      this.pending.set(String(id), { resolve, reject });
    });
    this.send({ jsonrpc: "2.0", id, method, params });
    return result;
  }

  sendResult(id, result) {
    this.send({ jsonrpc: "2.0", id, result });
  }

  sendError(id, code, message) {
    this.send({ jsonrpc: "2.0", id, error: { code, message } });
  }

  send(message) {
    this.output.write(`${JSON.stringify(message)}\n`);
  }
}

function toolResult(status) {
  return {
    content: [
      {
        text: JSON.stringify(status, null, 2),
        type: "text",
      },
    ],
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  new RecordReplayMCPServer({
    store: new SessionStore({
      recorder: NativeRecorderProcess.fromEnvironment(),
    }),
  }).listen();
}

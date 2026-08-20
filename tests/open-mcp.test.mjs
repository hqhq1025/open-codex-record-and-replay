import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import test from "node:test";

test("open MCP matches the three-tool lifecycle and elicitation contract", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "open-record-replay-home-"));
  const child = spawn(process.execPath, ["open/mcp-server.mjs"], {
    cwd: new URL("..", import.meta.url),
    env: { ...process.env, HOME: home },
    stdio: ["pipe", "pipe", "pipe"],
  });
  const lines = readline.createInterface({ input: child.stdout });
  const messages = [];
  const waiters = [];
  lines.on("line", (line) => {
    const message = JSON.parse(line);
    messages.push(message);
    for (const waiter of [...waiters]) waiter(message);
  });

  const waitFor = (predicate) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("MCP timeout")), 5000);
      const inspect = (message) => {
        if (!predicate(message)) return;
        clearTimeout(timer);
        waiters.splice(waiters.indexOf(inspect), 1);
        resolve(message);
      };
      waiters.push(inspect);
      for (const message of messages) inspect(message);
    });
  const send = (message) => {
    child.stdin.write(`${JSON.stringify(message)}\n`);
  };

  try {
    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: { elicitation: {} },
        clientInfo: { name: "test", version: "1" },
      },
    });
    const initialized = await waitFor((message) => message.id === 1);
    assert.equal(initialized.result.serverInfo.name, "Record & Replay");

    send({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const listed = await waitFor((message) => message.id === 2);
    assert.deepEqual(
      listed.result.tools.map((tool) => tool.name),
      ["event_stream_start", "event_stream_status", "event_stream_stop"],
    );

    send({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "event_stream_start", arguments: {} },
    });
    const elicitation = await waitFor(
      (message) => message.method === "elicitation/create",
    );
    assert.equal(
      elicitation.params._meta.connector_id,
      "record-and-replay",
    );
    send({
      jsonrpc: "2.0",
      id: elicitation.id,
      result: { action: "accept", content: {} },
    });
    const started = await waitFor((message) => message.id === 3);
    const startedStatus = parseToolResult(started);
    assert.equal(startedStatus.isRecording, true);

    send({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "event_stream_stop", arguments: {} },
    });
    const stopped = await waitFor((message) => message.id === 4);
    const stoppedStatus = parseToolResult(stopped);
    assert.equal(stoppedStatus.isRecording, false);
    assert.equal(stoppedStatus.endReason, "tool_stopped");
  } finally {
    child.kill("SIGTERM");
    lines.close();
    await rm(home, { recursive: true, force: true });
  }
});

function parseToolResult(message) {
  return JSON.parse(message.result.content[0].text);
}

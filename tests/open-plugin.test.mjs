import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import readline from "node:readline";
import test from "node:test";

test("open plugin manifest and launcher expose the MCP server", async () => {
  const manifest = JSON.parse(
    await readFile(new URL("../.codex-plugin/plugin.json", import.meta.url)),
  );
  const config = JSON.parse(
    await readFile(new URL("../.mcp.json", import.meta.url)),
  );
  assert.equal(manifest.name, "open-record-and-replay");
  assert.equal(manifest.license, "MIT");
  assert.equal(config.mcpServers["event-stream"].command, "./bin/open-record-replay-mcp");

  const child = spawn("./bin/open-record-replay-mcp", [], {
    cwd: new URL("..", import.meta.url),
    stdio: ["pipe", "pipe", "pipe"],
  });
  const lines = readline.createInterface({ input: child.stdout });
  try {
    const response = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Plugin MCP timeout")), 5000);
      lines.once("line", (line) => {
        clearTimeout(timer);
        resolve(JSON.parse(line));
      });
    });
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "plugin-test", version: "1" },
        },
      })}\n`,
    );
    const initialized = await response;
    assert.equal(initialized.result.serverInfo.name, "Record & Replay");
  } finally {
    child.kill("SIGTERM");
    lines.close();
  }
});

#!/usr/bin/env node

import { execFile, spawn } from "node:child_process";
import {
  cp,
  mkdtemp,
  readFile,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const root = path.resolve(new URL("..", import.meta.url).pathname);
const baseApp = path.join(root, "dist", "Record Replay Fixture.app");
const driver = path.join(
  baseApp,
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
  path.join(root, "evidence", "current", "official-privacy-smoke.json");
const scenarios = [
  {
    id: "control",
    bundleIdentifier: "org.openrecordreplay.privacy-control",
    bundleName: "Synthetic Privacy Control",
    windowTitle: "Synthetic Privacy Control",
  },
  {
    id: "excluded-application",
    bundleIdentifier: "com.apple.WindowManager",
    bundleName: "Synthetic Excluded Fixture",
    windowTitle: "Synthetic Excluded Fixture",
  },
  {
    id: "private-browsing",
    bundleIdentifier: "com.brave.Browser",
    bundleName: "Synthetic Browser Fixture",
    windowTitle: "(In incognito)",
  },
];

const temporaryRoot = await mkdtemp(
  path.join(os.tmpdir(), "record-replay-privacy-"),
);
const apps = [];
const mcp = createMCPClient();
let sessionDirectory = null;
let recordingStarted = false;
let recordingStopped = false;

try {
  await mcp.initialize();
  const preflight = await mcp.tool("event_stream_status", 2);
  if (preflight.isRecording) {
    throw new Error(
      `Refusing to disturb active official session: ${preflight.sessionID}`,
    );
  }

  const start = await mcp.tool("event_stream_start", 3);
  if (!start.isRecording) throw new Error("Official recording did not start.");
  recordingStarted = true;
  sessionDirectory = start.sessionDirectoryPath;

  for (const scenario of scenarios) {
    const appPath = await makeVariant(scenario);
    const executable = path.join(
      appPath,
      "Contents",
      "MacOS",
      "Record Replay Fixture",
    );
    const processIdentifier = await launchApplication(
      appPath,
      executable,
      scenario.windowTitle,
    );
    apps.push(processIdentifier);
    await execute(driver, ["--pid", String(processIdentifier)]);
    await delay(800);
    stopProcess(processIdentifier);
    await waitForProcessExit(processIdentifier);
    await delay(500);
    scenario.processIdentifier = processIdentifier;
  }

  const stopped = await mcp.tool("event_stream_stop", 4);
  recordingStopped = true;
  const events = await readJSONL(stopped.eventsPath);
  const suppressed = stopped.suppressedEventsPath
    ? await readJSONL(stopped.suppressedEventsPath, true)
    : [];

  const results = Object.fromEntries(
    scenarios.map((scenario) => {
      const visible = events.filter(
        (event) => isScenarioEvent(event, scenario),
      );
      const hidden = suppressed.filter(
        (event) => isScenarioEvent(event, scenario),
      );
      return [
        scenario.id,
        {
          bundleIdentifier: scenario.bundleIdentifier,
          windowTitle: scenario.windowTitle,
          processIdentifier: scenario.processIdentifier,
          eventCount: visible.length,
          suppressedEventCount: hidden.length,
          eventKinds: [...new Set(visible.map((event) => event.kind))],
          suppressedKinds: [...new Set(hidden.map((event) => event.kind))],
          observedBundleIdentifiers: [
            ...new Set(
              [...visible, ...hidden]
                .map((event) => event.app?.bundleIdentifier)
                .filter(Boolean),
            ),
          ],
          observedWindowTitles: [
            ...new Set(
              [...visible, ...hidden]
                .map((event) => event.window?.title)
                .filter(Boolean),
            ),
          ],
        },
      ];
    }),
  );

  const evidence = {
    schemaVersion: 1,
    collectedAt: new Date().toISOString(),
    endReason: stopped.endReason,
    results,
    assertions: {
      controlRecorded: results.control.eventCount > 0,
      excludedApplicationNotVisible:
        results["excluded-application"].eventCount === 0,
      excludedApplicationSuppressed:
        results["excluded-application"].suppressedEventCount > 0,
      privateBrowsingNotVisible:
        results["private-browsing"].eventCount === 0,
      privateBrowsingSuppressed:
        results["private-browsing"].suppressedEventCount > 0,
    },
  };
  await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  for (const processIdentifier of apps) stopProcess(processIdentifier);
  for (const processIdentifier of await processIDsUnderRoot(temporaryRoot)) {
    stopProcess(processIdentifier);
  }
  if (recordingStarted && !recordingStopped) {
    try {
      await mcp.tool("event_stream_stop", 99);
    } catch {
      // The exact recorded directory is still removed below.
    }
  }
  mcp.close();
  if (sessionDirectory) await deleteOfficialSession(sessionDirectory);
  if (temporaryRoot.startsWith(`${os.tmpdir()}/record-replay-privacy-`)) {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function makeVariant(scenario) {
  const appPath = path.join(temporaryRoot, `${scenario.id}.app`);
  await cp(baseApp, appPath, { recursive: true });
  const plist = path.join(appPath, "Contents", "Info.plist");
  await execute("/usr/libexec/PlistBuddy", [
    "-c",
    `Set :CFBundleIdentifier ${scenario.bundleIdentifier}`,
    "-c",
    `Set :CFBundleName ${scenario.bundleName}`,
    plist,
  ]);
  await execute("/usr/bin/codesign", ["--force", "--sign", "-", appPath]);
  return appPath;
}

function createMCPClient() {
  const child = spawn(client, ["event-stream", "mcp"], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  const lines = readline.createInterface({ input: child.stdout });
  const pending = new Map();
  lines.on("line", (line) => {
    const message = JSON.parse(line);
    if (message.method === "elicitation/create" && message.id != null) {
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: message.id,
          result: { action: "accept", content: {} },
        })}\n`,
      );
      return;
    }
    const waiter = pending.get(String(message.id));
    if (!waiter) return;
    pending.delete(String(message.id));
    waiter(message);
  });

  const request = (id, method, params) =>
    new Promise((resolve, reject) => {
      const key = String(id);
      const timer = setTimeout(() => {
        pending.delete(key);
        reject(new Error(`Official MCP timeout: ${method}`));
      }, 15_000);
      pending.set(key, (message) => {
        clearTimeout(timer);
        if (message.error) {
          reject(new Error(message.error.message));
        } else {
          resolve(message);
        }
      });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
      );
    });

  return {
    async initialize() {
      await request(1, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: { elicitation: {} },
        clientInfo: { name: "official-privacy-probe", version: "0.1.0" },
      });
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          method: "notifications/initialized",
          params: {},
        })}\n`,
      );
    },
    async tool(name, id) {
      const message = await request(id, "tools/call", {
        name,
        arguments: {},
      });
      const text = message.result?.content?.find(
        (item) => item.type === "text",
      )?.text;
      if (!text) throw new Error(`No text result from ${name}.`);
      try {
        return JSON.parse(text);
      } catch {
        throw new Error(text);
      }
    },
    close() {
      child.kill("SIGTERM");
      lines.close();
    },
  };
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

function execute(executable, args) {
  return new Promise((resolve, reject) => {
    execFile(executable, args, (error, stdout, stderr) => {
      if (error) reject(new Error(stderr.trim() || error.message));
      else resolve({ stdout, stderr });
    });
  });
}

async function launchApplication(appPath, executable, windowTitle) {
  const canonicalExecutable = await realpath(executable);
  const before = new Set(
    await processIDsForExecutable(canonicalExecutable),
  );
  await execute("/usr/bin/open", [
    "-n",
    appPath,
    "--args",
    "--fixture-window-title",
    windowTitle,
  ]);
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const processIdentifiers = await processIDsForExecutable(
      canonicalExecutable,
    );
    const processIdentifier = processIdentifiers.find(
      (candidate) => !before.has(candidate),
    );
    if (processIdentifier) {
      await delay(1200);
      return processIdentifier;
    }
    await delay(250);
  }
  throw new Error(`Fixture process did not launch: ${appPath}`);
}

async function processIDsForExecutable(executable) {
  const { stdout } = await execute("/bin/ps", [
    "-axo",
    "pid=,command=",
  ]);
  return stdout
    .split(/\r?\n/u)
    .flatMap((line) => {
      const match = line.trim().match(/^(\d+)\s+(.+)$/u);
      if (!match || !match[2].startsWith(executable)) return [];
      return [Number.parseInt(match[1], 10)];
    });
}

async function processIDsUnderRoot(rootPath) {
  const canonicalRoot = await realpath(rootPath).catch(() => rootPath);
  const { stdout } = await execute("/bin/ps", [
    "-axo",
    "pid=,command=",
  ]);
  return stdout
    .split(/\r?\n/u)
    .flatMap((line) => {
      const match = line.trim().match(/^(\d+)\s+(.+)$/u);
      if (!match || !match[2].startsWith(canonicalRoot)) return [];
      return [Number.parseInt(match[1], 10)];
    });
}

function stopProcess(processIdentifier) {
  try {
    process.kill(processIdentifier, "SIGTERM");
  } catch (error) {
    if (error.code !== "ESRCH") throw error;
  }
}

async function waitForProcessExit(processIdentifier) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      process.kill(processIdentifier, 0);
    } catch (error) {
      if (error.code === "ESRCH") return;
      throw error;
    }
    await delay(50);
  }
}

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function isScenarioEvent(event, scenario) {
  if (event.app?.processIdentifier === scenario.processIdentifier) return true;
  return (
    event.app?.bundleIdentifier === scenario.bundleIdentifier &&
    event.window?.title === scenario.windowTitle
  );
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

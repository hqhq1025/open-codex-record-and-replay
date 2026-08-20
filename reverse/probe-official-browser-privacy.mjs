#!/usr/bin/env node

import { execFile, spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";

const root = path.resolve(new URL("..", import.meta.url).pathname);
const chrome =
  process.env.RECORD_REPLAY_CHROME ??
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const driver = path.join(
  root,
  "dist",
  "Record Replay Fixture.app",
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
  path.join(
    root,
    "evidence",
    "current",
    "official-browser-privacy-smoke.json",
  );

const temporaryRoot = await mkdtemp(
  path.join(os.tmpdir(), "record-replay-browser-privacy-"),
);
const scenarios = [
  {
    id: "normal",
    incognito: false,
    title: "Record Replay Synthetic Normal Page",
  },
  {
    id: "incognito",
    incognito: true,
    title: "Record Replay Synthetic Incognito Page",
  },
];
for (const scenario of scenarios) {
  const pagePath = path.join(temporaryRoot, `${scenario.id}.html`);
  await writeFile(
    pagePath,
    [
      "<!doctype html>",
      `<title>${scenario.title}</title>`,
      `<main><h1>${scenario.title}</h1>`,
      "<input aria-label=\"Synthetic browser field\" value=\"safe-local-value\">",
      "</main>",
    ].join(""),
    "utf8",
  );
  scenario.pageURL = new URL(`file://${pagePath}`).href;
}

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
    const profile = path.join(temporaryRoot, scenario.id);
    const args = [
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--disable-sync",
      "--disable-extensions",
      "--disable-background-networking",
      "--new-window",
    ];
    if (scenario.incognito) args.push("--incognito");
    args.push(scenario.pageURL);
    const launch = spawn(chrome, args, { stdio: "ignore" });
    scenario.profile = profile;
    scenario.launchProcessIdentifier = launch.pid;
    scenario.processIdentifier = await driveProfileWhenReady(profile);
    await delay(1200);
    await stopProfileProcesses(profile);
    await delay(500);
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
        (event) =>
          event.app?.processIdentifier === scenario.processIdentifier ||
          event.window?.title?.startsWith(scenario.title),
      );
      const hidden = suppressed.filter(
        (event) =>
          event.app?.processIdentifier === scenario.processIdentifier ||
          event.window?.title?.startsWith(scenario.title),
      );
      return [
        scenario.id,
        {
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
                .filter((title) => title?.startsWith(scenario.title)),
            ),
          ],
          containsSyntheticPageValue: [...visible, ...hidden].some((event) =>
            JSON.stringify(event).includes("safe-local-value"),
          ),
        },
      ];
    }),
  );
  const evidence = {
    schemaVersion: 1,
    collectedAt: new Date().toISOString(),
    browserBundleIdentifier: "com.google.Chrome",
    isolatedProfiles: true,
    localPageOnly: true,
    endReason: stopped.endReason,
    aggregate: summarizeEvents(events, suppressed),
    results,
  };
  await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  for (const scenario of scenarios) {
    if (scenario.profile) await stopProfileProcesses(scenario.profile);
  }
  if (recordingStarted && !recordingStopped) {
    try {
      await mcp.tool("event_stream_stop", 99);
    } catch {
      // Exact session cleanup still runs below.
    }
  }
  mcp.close();
  if (sessionDirectory) await deleteOfficialSession(sessionDirectory);
  if (
    temporaryRoot.startsWith(
      `${os.tmpdir()}/record-replay-browser-privacy-`,
    )
  ) {
    await rm(temporaryRoot, { recursive: true, force: true });
  }
}

async function stopProfileProcesses(profile) {
  const { stdout } = await processListing();
  for (const line of stdout.split(/\r?\n/u)) {
    const match = line.trim().match(/^(\d+)\s+(.+)$/u);
    if (!match || !match[2].includes(`--user-data-dir=${profile}`)) continue;
    try {
      process.kill(Number.parseInt(match[1], 10), "SIGTERM");
    } catch (error) {
      if (error.code !== "ESRCH") throw error;
    }
  }
}

async function findChromeProcessIdentifier(profile) {
  const profileArgument = `--user-data-dir=${profile}`;
  const { stdout } = await processListing();
  for (const line of stdout.split(/\r?\n/u)) {
    const match = line.trim().match(/^(\d+)\s+(.+)$/u);
    if (
      match &&
      match[2].startsWith(chrome) &&
      match[2].includes(profileArgument) &&
      !match[2].includes("--type=")
    ) {
      return Number.parseInt(match[1], 10);
    }
  }
  return null;
}

async function driveProfileWhenReady(profile) {
  const attempts = 24;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const processIdentifier = await findChromeProcessIdentifier(profile);
    if (processIdentifier == null) {
      await delay(500);
      continue;
    }
    try {
      await execute(driver, [
        "--pid",
        String(processIdentifier),
        "--minimal",
      ]);
      return processIdentifier;
    } catch (error) {
      if (
        !error.message.includes("Fixture window is not available") &&
        !error.message.includes("Record Replay Fixture is not running")
      ) {
        throw error;
      }
      if (
        attempt === attempts
      ) {
        throw error;
      }
      await delay(500);
    }
  }
  throw new Error(`Chrome did not become AX-ready for profile: ${profile}`);
}

function processListing() {
  return execute("/bin/ps", ["-axo", "pid=,command="]);
}

function summarizeEvents(visible, hidden) {
  const summarize = (records) => {
    const apps = new Map();
    for (const event of records) {
      const key = [
        event.app?.bundleIdentifier ?? "",
        event.app?.processIdentifier ?? "",
        event.window?.title ?? "",
      ].join("\u0000");
      const existing = apps.get(key) ?? {
        bundleIdentifier: event.app?.bundleIdentifier ?? null,
        processIdentifier: event.app?.processIdentifier ?? null,
        windowTitle: redactedWindowTitle(event.window?.title),
        eventCount: 0,
        eventKinds: new Set(),
      };
      existing.eventCount += 1;
      existing.eventKinds.add(event.kind);
      apps.set(key, existing);
    }
    return {
      eventCount: records.length,
      eventKinds: [...new Set(records.map((event) => event.kind))],
      apps: [...apps.values()].map((app) => ({
        ...app,
        eventKinds: [...app.eventKinds],
      })),
    };
  };
  return {
    visible: summarize(visible),
    suppressed: summarize(hidden),
  };
}

function redactedWindowTitle(title) {
  if (title == null || title === "") return title ?? null;
  if (title.startsWith("Record Replay Synthetic")) return title;
  return "<redacted-nonfixture-window>";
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
        if (message.error) reject(new Error(message.error.message));
        else resolve(message);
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
        clientInfo: {
          name: "official-browser-privacy-probe",
          version: "0.1.0",
        },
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

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function delay(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

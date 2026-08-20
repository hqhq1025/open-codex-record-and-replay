#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const projectRoot = path.resolve(new URL("..", import.meta.url).pathname);
const home = os.homedir();
const chatGPTApp = process.env.CODEX_APP_PATH ?? "/Applications/ChatGPT.app";
const computerUseApp =
  process.env.CODEX_COMPUTER_USE_APP ??
  path.join(home, ".codex", "computer-use", "Codex Computer Use.app");
const marketplaceRoot =
  process.env.CODEX_BUNDLED_MARKETPLACE ??
  path.join(
    home,
    ".codex",
    ".tmp",
    "bundled-marketplaces",
    "openai-bundled",
    "plugins",
  );
const recordReplayPlugin = path.join(marketplaceRoot, "record-and-replay");
const serviceBinary = path.join(
  computerUseApp,
  "Contents",
  "MacOS",
  "SkyComputerUseService",
);
const outputPath =
  argumentValue("--out") ??
  path.join(projectRoot, "evidence", "current", "static.json");

for (const required of [
  chatGPTApp,
  computerUseApp,
  recordReplayPlugin,
  serviceBinary,
]) {
  if (!existsSync(required)) {
    throw new Error(`Required installed artifact not found: ${required}`);
  }
}

const pluginManifestPath = path.join(
  recordReplayPlugin,
  ".codex-plugin",
  "plugin.json",
);
const mcpConfigPath = path.join(recordReplayPlugin, ".mcp.json");
const skillPath = path.join(
  recordReplayPlugin,
  "skills",
  "record-and-replay",
  "SKILL.md",
);
const pluginManifest = JSON.parse(readFileSync(pluginManifestPath, "utf8"));
const mcpConfig = JSON.parse(readFileSync(mcpConfigPath, "utf8"));
const skillText = readFileSync(skillPath, "utf8");
const symbolPattern =
  "EventStream|ComputerUseIPCEventStream|RecordAndReplay|RecordingControls";
const demangledSymbols = command(
  "/bin/zsh",
  [
    "-lc",
    `nm -arch arm64 -nm ${shellQuote(serviceBinary)} 2>/dev/null | xcrun swift-demangle --compact | rg ${shellQuote(symbolPattern)}`,
  ],
  90_000,
);
const stringFilters = [
  "Record & Replay",
  "draft-memory",
  "create-replay-skill",
  "draft-replay-plan",
  "record-and-replay-skill.md",
  "recording_controls_cancelled",
  "recording_controls_stopped",
  "events.jsonl",
  "session.json",
  "fullTree",
  "diffFromPrevious",
  'model_reasoning_effort="medium"',
  'model_provider="openai-memgen"',
  "skills.bundled.enabled=false",
  "skills.config=[]",
  "SkysightMemoryPipeline",
  "session.started",
  "session.ended",
  "window.changed",
  "mouse.click",
  "mouse.context_menu",
  "mouse.drag",
  "keyboard.text_input",
  "keyboard.submit",
  "keyboard.shortcut",
  "terminal.value_changed",
  "selection.changed",
  "debug.error",
];
const stringFilterArguments = stringFilters
  .map((value) => `-e ${shellQuote(value)}`)
  .join(" ");
const binaryStrings = command(
  "/bin/zsh",
  [
    "-lc",
    `/usr/bin/strings -a ${shellQuote(serviceBinary)} | rg -F ${stringFilterArguments}`,
  ],
  30_000,
);

const symbolNeedles = [
  "EventStreamRecorder",
  "EventStreamJSONLWriter",
  "EventStreamService",
  "EventStreamMCPServer",
  "EventStreamCodexPromptLibrary",
  "EventStreamCodexEvaluator",
  "ComputerUseIPCEventStreamStartRequest",
  "ComputerUseIPCEventStreamStatusRequest",
  "ComputerUseIPCEventStreamStopRequest",
  "ComputerUseIPCEventStreamSessionStatus",
  "ComputerUseIPCEventStreamEndReason",
];
const stringNeedles = [
  "Record & Replay",
  "draft-memory",
  "create-replay-skill",
  "draft-replay-plan",
  "record-and-replay-skill.md",
  "recording_controls_cancelled",
  "recording_controls_stopped",
  "events.jsonl",
  "session.json",
  "fullTree",
  "diffFromPrevious",
];
const eventKinds = [
  "session.started",
  "session.ended",
  "window.changed",
  "mouse.click",
  "mouse.context_menu",
  "mouse.drag",
  "keyboard.text_input",
  "keyboard.submit",
  "keyboard.shortcut",
  "terminal.value_changed",
  "selection.changed",
  "debug.error",
];

const evidence = {
  schemaVersion: 1,
  collectedAt: new Date().toISOString(),
  artifacts: {
    chatGPT: appIdentity(chatGPTApp),
    computerUse: {
      ...appIdentity(computerUseApp),
      executableSha256: sha256(serviceBinary),
      executableUUID: command("/usr/bin/dwarfdump", ["--uuid", serviceBinary]),
      signingIdentifier: signingIdentifier(computerUseApp),
    },
    recordAndReplayPlugin: {
      version: pluginManifest.version,
      name: pluginManifest.name,
      description: pluginManifest.description,
      license: pluginManifest.license,
      manifestSha256: sha256(pluginManifestPath),
      mcpConfigSha256: sha256(mcpConfigPath),
      skillSha256: sha256(skillPath),
      mcpServerNames: Object.keys(mcpConfig.mcpServers ?? {}),
      defaultPromptCount: pluginManifest.interface?.defaultPrompt?.length ?? 0,
    },
  },
  staticContract: {
    symbols: Object.fromEntries(
      symbolNeedles.map((needle) => [
        needle,
        demangledSymbols.includes(needle),
      ]),
    ),
    strings: Object.fromEntries(
      stringNeedles.map((needle) => [needle, binaryStrings.includes(needle)]),
    ),
    adjacentSkysightConfigMarkers: {
      ownerType: binaryStrings.includes("SkysightMemoryPipeline"),
      mediumReasoning: binaryStrings.includes(
        'model_reasoning_effort="medium"',
      ),
      memgenProvider: binaryStrings.includes(
        'model_provider="openai-memgen"',
      ),
      bundledSkillsDisabled: binaryStrings.includes(
        "skills.bundled.enabled=false",
      ),
      configuredSkillsEmpty: binaryStrings.includes("skills.config=[]"),
      excludedFromRecordAndReplayEvaluator: true,
    },
    eventKinds: Object.fromEntries(
      eventKinds.map((kind) => [kind, binaryStrings.includes(kind)]),
    ),
    skillInstructions: {
      mentionsStart: skillText.includes("event_stream_start"),
      mentionsStatus: skillText.includes("event_stream_status"),
      mentionsStop: skillText.includes("event_stream_stop"),
      readsMetadataPath: skillText.includes("metadataPath"),
      readsEventsPath: skillText.includes("eventsPath"),
      requiresSkillCreator: skillText.includes("skill-creator"),
      treatsEventsAsPrimaryEvidence: skillText.includes(
        "events.jsonl` as the primary evidence",
      ),
    },
  },
};

await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(
  outputPath,
  `${JSON.stringify(normalizeObject(evidence), null, 2)}\n`,
  "utf8",
);
console.log(outputPath);

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function appIdentity(appPath) {
  const plist = path.join(appPath, "Contents", "Info.plist");
  return {
    version: plistValue(plist, "CFBundleShortVersionString"),
    build: plistValue(plist, "CFBundleVersion"),
    bundleIdentifier: plistValue(plist, "CFBundleIdentifier"),
  };
}

function plistValue(plist, key) {
  return command("/usr/bin/plutil", [
    "-extract",
    key,
    "raw",
    "-o",
    "-",
    plist,
  ]);
}

function signingIdentifier(appPath) {
  const output = command(
    "/bin/zsh",
    [
      "-lc",
      `/usr/bin/codesign -dvv ${shellQuote(appPath)} 2>&1 | rg '^Identifier='`,
    ],
    10_000,
  );
  return output
    .split(/\r?\n/u)
    .find((line) => line.startsWith("Identifier="))
    ?.slice("Identifier=".length) ?? null;
}

function sha256(filePath) {
  const hash = createHash("sha256");
  hash.update(readFileSync(filePath));
  return hash.digest("hex");
}

function command(executable, args, timeout = 10_000) {
  return execFileSync(executable, args, {
    encoding: "utf8",
    timeout,
    maxBuffer: 16 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

function shellQuote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

function normalizeObject(value) {
  if (typeof value === "string") {
    return value.replaceAll(home, "$HOME");
  }
  if (Array.isArray(value)) return value.map(normalizeObject);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, normalizeObject(item)]),
  );
}

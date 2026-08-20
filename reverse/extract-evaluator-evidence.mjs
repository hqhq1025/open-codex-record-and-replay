#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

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
const outputPath =
  argumentValue("--out") ??
  path.join(projectRoot, "evidence", "current", "evaluator.json");

const symbols = demangledSymbols();
const listModels = requiredSymbol(
  symbols,
  "EventStreamCodexEvaluator.listModels() async throws",
);
const run = requiredSymbol(
  symbols,
  "EventStreamCodexEvaluator.run(prompt:",
);
const evaluatorDeinit = requiredSymbol(
  symbols,
  "EventStreamCodexEvaluator.__deallocating_deinit",
);
const allStrings = command("/usr/bin/strings", ["-a", serviceBinary], 30_000);
const listModelDisassembly = disassemble(listModels.address, run.address);
const runDisassembly = disassemble(run.address, evaluatorDeinit.address);
const listModelFragments = decodeShortStringFragments(listModelDisassembly);
const runFragments = decodeShortStringFragments(runDisassembly);

const developerInstructions = requiredLine(
  allStrings,
  "You are evaluating a local Sky event stream prototype.",
);
const promptIds = [
  "describe-activity",
  "suggest-next-actions",
  "draft-memory",
  "draft-replay-plan",
  "create-replay-skill",
];
const errorMessages = [
  "Codex turn failed",
  "Codex app-server did not return a valid model list",
  "Codex app-server did not return a turn id",
  "Codex app-server did not return a thread id",
];
const historyOnlyMarkers = [
  'model_reasoning_effort="medium"',
  'model_provider="openai-memgen"',
  "features.memories=false",
  "features.apps=false",
  "features.plugins=false",
  'web_search="disabled"',
  "skills.bundled.enabled=false",
  "skills.config=[]",
];

const evidence = {
  schemaVersion: 1,
  collectedAt: new Date().toISOString(),
  executableSha256: sha256(serviceBinary),
  functions: {
    listModels: {
      address: hex(listModels.address),
      endAddress: hex(run.address),
      signature: listModels.text,
    },
    run: {
      address: hex(run.address),
      endAddress: hex(evaluatorDeinit.address),
      signature: run.text,
    },
  },
  listModelsContract: {
    endpoint:
      hasFragments(listModelFragments, ["model/li"]) &&
      /\bmov\s+x1,\s+#0x7473\b/u.test(listModelDisassembly)
        ? "model/list"
        : null,
    request: {
      includeHidden: hasFragments(listModelFragments, ["includeH", "idden"]),
      limit: hasFragments(listModelFragments, ["limit"]),
      observedLimit: listModelDisassembly.includes("mov\tw9, #0x64") ? 100 : null,
    },
    responseFields: {
      model: hasFragments(listModelFragments, ["model"]),
      displayName: hasFragments(listModelFragments, ["displayN", "ame"]),
      isDefault: hasFragments(listModelFragments, ["isDefaul"]),
      hidden: hasFragments(listModelFragments, ["hidden"]),
    },
  },
  runContract: {
    appServerMethods: {
      threadStart: hasFragments(runFragments, ["thread/s", "tart"]),
      turnStart: hasFragments(runFragments, ["turn/sta"]),
      turnCompleted: hasFragments(runFragments, ["turn/com", "pleted"]),
    },
    runtimePolicy: {
      approvalPolicy: hasFragments(runFragments, ["approval", "Policy"])
        ? "never"
        : null,
      sandbox: hasFragments(runFragments, ["sandbox", "workspac", "e-write"])
        ? "workspace-write"
        : null,
      ephemeral: hasFragments(runFragments, ["ephemera"]),
      timeoutInjected: symbols.some((item) =>
        item.text.includes(
          "EventStreamCodexEvaluator.__allocating_init(timeout: Swift.Double)",
        ),
      ),
    },
    streamedNotification: includesLine(allStrings, "item/agentMessage/delta"),
    resultFields: {
      threadID: symbols.some((item) =>
        item.text.includes("EventStreamCodexRunResult.threadID.getter"),
      ),
      turnID: symbols.some((item) =>
        item.text.includes("EventStreamCodexRunResult.turnID.getter"),
      ),
      response: symbols.some((item) =>
        item.text.includes("EventStreamCodexRunResult.response.getter"),
      ),
    },
    acceptsOptionalModel: run.text.includes("model: Swift.String?"),
    acceptsAsyncProgress: run.text.includes(
      "progress: (@Sendable (Swift.String) async -> ())?",
    ),
  },
  promptLibrary: {
    ids: Object.fromEntries(
      promptIds.map((id) => [id, includesLine(allStrings, id)]),
    ),
    placeholders: {
      eventStreamPath: includesLine(allStrings, "{{EVENT_STREAM_PATH}}"),
      eventStreamDirectory: includesLine(
        allStrings,
        "{{EVENT_STREAM_DIRECTORY}}",
      ),
      currentDate: includesLine(allStrings, "{{CURRENT_DATE}}"),
    },
    outputFiles: {
      memory: includesLine(allStrings, "/memory.md"),
      replaySkill: includesLine(allStrings, "/record-and-replay-skill.md"),
    },
    developerInstructionsSha256: hashText(developerInstructions),
    developerInstructionsLength: developerInstructions.length,
  },
  errors: Object.fromEntries(
    errorMessages.map((message) => [message, includesLine(allStrings, message)]),
  ),
  exposureBoundary: {
    nativeIPCRequestTypePresent: symbols.some(
      (item) =>
        item.text.includes("ComputerUseIPCEventStream") &&
        item.text.includes("Evaluator"),
    ),
    mcpEvaluatorToolPresent:
      includesLine(allStrings, "event_stream_evaluate") ||
      includesLine(allStrings, "event_stream_run_prompt"),
    officialRunDynamicallyInvoked: false,
  },
  ownershipBoundary: {
    eventStreamEvaluatorType: includesLine(
      allStrings,
      "_TtC11ComputerUse25EventStreamCodexEvaluator",
    ),
    skysightMemoryPipelineType: includesLine(
      allStrings,
      "_TtC11ComputerUse22SkysightMemoryPipeline",
    ),
    historyOnlyConfigMarkers: Object.fromEntries(
      historyOnlyMarkers.map((marker) => [
        marker,
        includesLine(allStrings, marker),
      ]),
    ),
    conclusion:
      "The memgen and disabled-feature configuration block belongs to the adjacent Skysight memory pipeline, not EventStreamCodexEvaluator.",
  },
};

await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
console.log(outputPath);

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function demangledSymbols() {
  const output = command(
    "/bin/zsh",
    [
      "-lc",
      `nm -arch arm64 -nm ${shellQuote(serviceBinary)} 2>/dev/null | xcrun swift-demangle --compact`,
    ],
    60_000,
  );
  return output
    .split(/\r?\n/u)
    .map((line) => {
      const match = line.match(/^([0-9a-f]{16})\s+.*?\s(.+)$/u);
      return match
        ? { address: Number.parseInt(match[1], 16), text: match[2] }
        : null;
    })
    .filter(Boolean);
}

function requiredSymbol(items, needle) {
  const result = items.find((item) => item.text.includes(needle));
  if (!result) throw new Error(`Required symbol not found: ${needle}`);
  return result;
}

function disassemble(start, end) {
  return command(
    "/usr/bin/xcrun",
    [
      "llvm-objdump",
      "--disassemble",
      `--start-address=${hex(start)}`,
      `--stop-address=${hex(end)}`,
      "--symbolize-operands",
      serviceBinary,
    ],
    60_000,
  );
}

function decodeShortStringFragments(disassembly) {
  const fragments = [];
  let current = null;

  const flush = () => {
    if (!current) return;
    const bytes = Buffer.alloc(8);
    bytes.writeBigUInt64LE(current.value);
    const text = [...bytes]
      .map((value) =>
        value >= 0x20 && value < 0x7f ? String.fromCharCode(value) : "",
      )
      .join("");
    if (/[A-Za-z]{3}/u.test(text)) fragments.push(text);
    current = null;
  };

  for (const line of disassembly.split(/\r?\n/u)) {
    const mov = line.match(
      /\bmov\s+x(\d+),\s+#(?:0x([0-9a-f]+)|-0x([0-9a-f]+))/iu,
    );
    if (mov) {
      flush();
      current = {
        register: mov[1],
        value: mov[2]
          ? BigInt(`0x${mov[2]}`)
          : BigInt.asUintN(64, -BigInt(`0x${mov[3]}`)),
      };
      continue;
    }
    const movk = line.match(
      /\bmovk\s+x(\d+),\s+#0x([0-9a-f]+)(?:,\s+lsl\s+#(\d+))?/iu,
    );
    if (movk && current?.register === movk[1]) {
      const shift = BigInt(movk[3] ?? 0);
      const mask = BigInt.asUintN(64, ~(0xffffn << shift));
      current.value =
        (current.value & mask) | (BigInt(`0x${movk[2]}`) << shift);
      continue;
    }
    if (current && /^\s*[0-9a-f]+:/iu.test(line)) flush();
  }
  flush();
  return fragments;
}

function hasFragments(haystack, needles) {
  return needles.every((needle) =>
    haystack.some((fragment) => fragment.includes(needle)),
  );
}

function requiredLine(text, prefix) {
  const line = text
    .split(/\r?\n/u)
    .find((candidate) => candidate.startsWith(prefix));
  if (!line) throw new Error(`Required string not found: ${prefix}`);
  return line;
}

function includesLine(text, needle) {
  return text.includes(needle);
}

function sha256(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function hashText(value) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function hex(value) {
  return `0x${value.toString(16)}`;
}

function command(executable, args, timeout = 10_000) {
  return execFileSync(executable, args, {
    encoding: "utf8",
    timeout,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

function shellQuote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

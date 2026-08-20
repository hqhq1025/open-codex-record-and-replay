#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const root = path.resolve(new URL("..", import.meta.url).pathname);
const binary =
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
  path.join(root, "evidence", "current", "lifecycle.json");

const symbols = command(
  "/bin/zsh",
  [
    "-lc",
    `nm -arch arm64 -nm ${quote(binary)} 2>/dev/null | xcrun swift-demangle --compact`,
  ],
  90_000,
);
const strings = command("/usr/bin/strings", ["-a", binary], 30_000);
const table = parseSymbols(symbols);
const addresses = {
  maxDurationGetter: findAddress("EventStreamService.maxDurationSeconds.getter"),
  start: findAddress("EventStreamService.start(originatingThreadID:"),
  status: findAddress("EventStreamService.status()"),
  stop: findAddress("EventStreamService.stop(reason:"),
  deinit: findAddress("EventStreamService.deinit"),
  endReasonRawValue: findAddress(
    "ComputerUseIPCEventStreamEndReason.rawValue.getter",
  ),
};
const service = disassemble(addresses.start, addresses.deinit);
const maxGetter = disassemble(
  addresses.maxDurationGetter,
  addresses.maxDurationGetter + 16,
);
const endReasonGetter = disassemble(
  addresses.endReasonRawValue,
  addresses.endReasonRawValue + 220,
);

const autoStopCall = findAutoStopCall(service, addresses.stop);

const evidence = {
  schemaVersion: 1,
  collectedAt: new Date().toISOString(),
  executableSha256: sha256(binary),
  maximumDuration: {
    seconds: decodeMaxDuration(maxGetter),
    getterAddress: hex(addresses.maxDurationGetter),
    instanceFieldPresent: symbols.includes(
      'EventStreamService with unmangled suffix ".maximumDurationSeconds"',
    ),
    statusFieldPresent: symbols.includes(
      "ComputerUseIPCEventStreamSessionStatus.maxDurationSeconds.getter",
    ),
  },
  endReasons: {
    serviceTerminated: strings.includes("service_terminated"),
    controlsCancelled: strings.includes("recording_controls_cancelled"),
    controlsStopped: strings.includes("recording_controls_stopped"),
    debugUIStopped: strings.includes("debug_ui_stopped"),
    maxDuration: strings.includes("max_duration"),
    rawValueGetterHandlesCaseFour:
      /cmp\s+w8,\s+#0x4/u.test(endReasonGetter) &&
      /mov\s+x16,\s+#0x616d/u.test(endReasonGetter),
  },
  tasks: {
    autoStopTaskField: symbols.includes(
      'EventStreamService with unmangled suffix ".autoStopTask"',
    ),
    recordProcessingTaskField: symbols.includes(
      'EventStreamService with unmangled suffix ".recordProcessingTask"',
    ),
    stopCancelsAutoStopTask:
      /ldr\s+x21,\s+\[x8,\s+#0x8a8\]/u.test(service) &&
      /str\s+xzr,\s+\[x26,\s+x21\]/u.test(service),
    stopCancelsRecordProcessingTask:
      /ldr\s+x21,\s+\[x8,\s+#0x8c8\]/u.test(service) &&
      /str\s+xzr,\s+\[x20,\s+x21\]/u.test(service),
  },
  autoStop: {
    stopAddress: hex(addresses.stop),
    callSite: autoStopCall?.callSite ?? null,
    reasonCase: autoStopCall?.reasonCase ?? null,
    reasonRawValue: autoStopCall?.reasonCase === 4 ? "max_duration" : null,
    dynamicallyWaitedFullDuration: false,
  },
  notifications: {
    recordingState: symbols.includes(
      "eventStreamServiceRecordingStateDidChange",
    ),
    observedApplications: symbols.includes(
      "eventStreamServiceObservedApplicationsDidChange",
    ),
    urlPolicyState: symbols.includes(
      "eventStreamServiceURLPolicyStateDidChange",
    ),
  },
  telemetry: {
    recordingStarted: strings.includes(
      "AnalyticsEvents_V1_CodexRecordAndReplayRecordingStarted",
    ),
    recordingEnded: strings.includes(
      "AnalyticsEvents_V1_CodexRecordAndReplayRecordingEnded",
    ),
  },
};

await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
console.log(outputPath);

function findAutoStopCall(disassemblyText, stopAddress) {
  const lines = disassemblyText.split(/\r?\n/u);
  for (let index = 1; index < lines.length; index += 1) {
    if (!callsTarget(lines[index], stopAddress)) continue;
    const reason = lines[index - 1].match(/mov\s+w0,\s+#0x([0-9a-f]+)/u);
    if (!reason) continue;
    return {
      callSite: `0x${lines[index].match(/^([0-9a-f]+):/u)?.[1]}`,
      reasonCase: Number.parseInt(reason[1], 16),
    };
  }
  return null;
}

function callsTarget(line, target) {
  return new RegExp(
    `\\bbl\\s+0x0*${target.toString(16)}(?:\\s|$)`,
    "u",
  ).test(line);
}

function decodeMaxDuration(disassemblyText) {
  const low = disassemblyText.match(/mov\s+x8,\s+#0x([0-9a-f]+)/u);
  const high = disassemblyText.match(
    /movk\s+x8,\s+#0x([0-9a-f]+),\s+lsl\s+#48/u,
  );
  if (!low || !high) throw new Error("Could not decode duration getter.");
  const bits =
    BigInt(`0x${low[1]}`) | (BigInt(`0x${high[1]}`) << BigInt(48));
  const buffer = Buffer.alloc(8);
  buffer.writeBigUInt64LE(bits);
  return buffer.readDoubleLE();
}

function parseSymbols(output) {
  return output.split(/\r?\n/u).flatMap((line) => {
    const match = line.match(/^([0-9a-f]{16}) .+? (.+)$/u);
    if (!match) return [];
    return [{ address: Number.parseInt(match[1], 16), name: match[2] }];
  });
}

function findAddress(needle) {
  const symbol = table.find((candidate) => candidate.name.includes(needle));
  if (!symbol) throw new Error(`Missing symbol: ${needle}`);
  return symbol.address;
}

function disassemble(start, end) {
  return command(
    "/usr/bin/xcrun",
    [
      "llvm-objdump",
      "--disassemble",
      `--start-address=${hex(start)}`,
      `--stop-address=${hex(end)}`,
      binary,
    ],
    30_000,
  );
}

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function sha256(filePath) {
  return createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

function command(executable, args, timeout) {
  return execFileSync(executable, args, {
    encoding: "utf8",
    timeout,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"],
  }).trim();
}

function hex(value) {
  return `0x${value.toString(16)}`;
}

function quote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

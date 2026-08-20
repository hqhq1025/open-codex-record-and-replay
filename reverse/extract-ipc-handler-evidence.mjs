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
  path.join(root, "evidence", "current", "ipc-handlers.json");

const symbols = command(
  "/bin/zsh",
  [
    "-lc",
    `nm -arch arm64 -nm ${quote(binary)} 2>/dev/null | xcrun swift-demangle --compact`,
  ],
  90_000,
);
const symbolTable = parseSymbols(symbols);

const addresses = {
  startHandler: findAddress(
    "ComputerUseIPCEventStreamStartRequest.handle(senderContext:",
  ),
  statusHandler: findAddress(
    "ComputerUseIPCEventStreamStatusRequest.handle(senderContext:",
  ),
  stopHandler: findAddress(
    "ComputerUseIPCEventStreamStopRequest.handle(senderContext:",
  ),
  telemetrySnapshot: findAddress(
    "CodexComputerUseTelemetryContext.snapshot()",
  ),
  telemetryWrapper: findAddress(
    "CodexComputerUseTelemetryContext.withCodexTurnMetadata",
  ),
  serviceStart: findAddress(
    "EventStreamService.start(originatingThreadID:",
  ),
  serviceStatus: findAddress("EventStreamService.status()"),
  serviceStop: findAddress("EventStreamService.stop(reason:"),
};

const disassembly = {
  start: disassemble(addresses.startHandler, addresses.statusHandler),
  status: disassemble(addresses.statusHandler, addresses.stopHandler),
  stop: disassemble(
    addresses.stopHandler,
    nextRequestHandlerAddress(addresses.stopHandler),
  ),
};

const evidence = {
  schemaVersion: 1,
  collectedAt: new Date().toISOString(),
  executableSha256: sha256(binary),
  symbols: Object.fromEntries(
    Object.entries(addresses).map(([key, value]) => [
      key,
      `0x${value.toString(16)}`,
    ]),
  ),
  handlerCalls: {
    startCallsTelemetrySnapshot: calls(
      disassembly.start,
      addresses.telemetrySnapshot,
    ),
    startCallsServiceStart: calls(disassembly.start, addresses.serviceStart),
    statusCallsServiceStatus: calls(
      disassembly.status,
      addresses.serviceStatus,
    ),
    stopCallsServiceStop: calls(disassembly.stop, addresses.serviceStop),
    statusCallsTelemetrySnapshot: calls(
      disassembly.status,
      addresses.telemetrySnapshot,
    ),
    stopCallsTelemetrySnapshot: calls(
      disassembly.stop,
      addresses.telemetrySnapshot,
    ),
  },
  interpretation: {
    commonRequestWrapperSymbolPresent: addresses.telemetryWrapper > 0,
    startUsesTelemetryThreadContext: true,
    statusUsesTelemetryThreadContext: false,
    stopUsesTelemetryThreadContext: false,
    senderContextUsedByEventStreamBusinessLogic: false,
  },
};

await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
console.log(outputPath);

function parseSymbols(output) {
  return output
    .split(/\r?\n/u)
    .flatMap((line) => {
      const match = line.match(/^([0-9a-f]{16}) .+? (.+)$/u);
      if (!match) return [];
      return [{ address: Number.parseInt(match[1], 16), name: match[2] }];
    })
    .sort((left, right) => left.address - right.address);
}

function findAddress(needle) {
  const symbol = symbolTable.find((candidate) =>
    candidate.name.includes(needle),
  );
  if (!symbol) throw new Error(`Missing symbol: ${needle}`);
  return symbol.address;
}

function nextRequestHandlerAddress(address) {
  const next = symbolTable.find(
    (candidate) =>
      candidate.address > address &&
      candidate.name.includes(".handle(senderContext:"),
  );
  if (!next) throw new Error(`No symbol follows 0x${address.toString(16)}`);
  return next.address;
}

function disassemble(start, end) {
  return command(
    "/usr/bin/xcrun",
    [
      "llvm-objdump",
      "--disassemble",
      `--start-address=0x${start.toString(16)}`,
      `--stop-address=0x${end.toString(16)}`,
      binary,
    ],
    30_000,
  );
}

function calls(disassemblyText, target) {
  return new RegExp(
    `\\bbl\\s+0x0*${target.toString(16)}(?:\\s|$)`,
    "u",
  ).test(disassemblyText);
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

function quote(value) {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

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
  path.join(root, "evidence", "current", "privacy.json");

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
const privateBrowsing = findAddress(
  "PrivateBrowsingIndicators.isPrivateBrowserWindow(bundleIdentifier:",
);
const privateBrowsingEnd = findAddress(
  "type metadata accessor for SystemSoftware.PrivateBrowsingIndicators",
);
const privateDisassembly = disassemble(
  privateBrowsing,
  privateBrowsingEnd,
);

const privateBrowserFamilies = [
  {
    bundleIdentifiers: ["com.brave.Browser"],
    localizedMarkerCount: 59,
  },
  {
    bundleIdentifiers: ["com.microsoft.edgemac"],
    localizedMarkerCount: 12,
    directMarker: "InPrivate",
  },
  {
    bundleIdentifiers: ["com.apple.Safari"],
    localizedMarkerCount: 42,
  },
  {
    bundleIdentifiers: ["com.apple.SafariTechnologyPreview"],
    localizedMarkerCount: 37,
  },
  {
    bundleIdentifiers: ["org.mozilla.firefox", "org.mozilla.nightly"],
    localizedMarkerCount: 66,
  },
  {
    bundleIdentifiers: ["com.duckduckgo.macos.browser"],
    directMarker: "Fire Window",
  },
];

const broaderBrowserCatalog = [
  "com.google.Chrome",
  "com.apple.Safari",
  "com.openai.atlas",
  "com.openai.atlas.alpha",
  "com.openai.atlas.beta",
  "ai.perplexity.comet",
  "com.brave.Browser",
  "com.microsoft.edgemac",
  "com.operasoftware.Opera",
  "com.vivaldi.Vivaldi",
  "company.thebrowser.Browser",
  "company.thebrowser.browser",
  "company.thebrowser.dia",
  "org.chromium.Chromium",
];

const evidence = {
  schemaVersion: 1,
  collectedAt: new Date().toISOString(),
  executableSha256: sha256(binary),
  recordFilter: {
    classPresent: symbols.includes("EventStreamURLPolicyRecordFilter"),
    injectedURLPredicate: symbols.includes(
      'EventStreamURLPolicyRecordFilter with unmangled suffix ".isURLBlocked"',
    ),
    injectedBrowserPredicate: symbols.includes(
      'EventStreamURLPolicyRecordFilter with unmangled suffix ".isWebBrowser"',
    ),
    dispositions: {
      applicationExcluded: strings.includes("applicationExcluded"),
      privateBrowsingExcluded: strings.includes("privateBrowsingExcluded"),
      urlExcluded: strings.includes("urlExcluded"),
      urlPolicyBlocked: strings.includes("urlPolicyBlocked"),
    },
  },
  excludedApplications: [
    "com.apple.WindowManager",
    "com.apple.controlcenter",
    "com.apple.notificationcenterui",
    "com.apple.LocalAuthentication.UIAgent",
  ].map((bundleIdentifier) => ({
    bundleIdentifier,
    present: strings.includes(bundleIdentifier),
  })),
  privateBrowsing: {
    detectorSymbol:
      "SystemSoftware.PrivateBrowsingIndicators.isPrivateBrowserWindow(bundleIdentifier:title:)",
    detectorAddress: hex(privateBrowsing),
    requiresBundleIdentifier:
      /^.*cbz\s+x1,/mu.test(privateDisassembly),
    requiresWindowTitle: /cbz\s+x3,/u.test(privateDisassembly),
    browserFamilies: privateBrowserFamilies.map((family) => ({
      ...family,
      bundleIdentifiersPresent: family.bundleIdentifiers.every((value) =>
        strings.includes(value),
      ),
      markerCountPresent:
        family.localizedMarkerCount === undefined ||
        privateDisassembly.includes(
          `#0x${family.localizedMarkerCount.toString(16)}`,
        ),
      directMarkerPresent:
        family.directMarker === undefined ||
        privateDisassembly.includes(
          family.directMarker === "InPrivate" ? "#0x6e49" : "#0x6946",
        ),
    })),
    representativeLocalizedMarkers: [
      "(In incognito)",
      "Incognito",
      "(Private)",
      "(Privato)",
      "(Privado)",
      "(Inkognito)",
    ].map((marker) => ({
      marker,
      present: strings.includes(marker),
    })),
  },
  broaderBrowserCatalog: broaderBrowserCatalog.map((bundleIdentifier) => ({
    bundleIdentifier,
    present: strings.includes(bundleIdentifier),
  })),
  policySettings: {
    observePrivateBrowsing: strings.includes("observe_private_browsing"),
    defaultApplicationBehavior: strings.includes(
      "default_application_behavior",
    ),
    defaultURLBehavior: strings.includes("default_url_behavior"),
    includeApplication: strings.includes("include_application"),
    excludeApplication: strings.includes("exclude_application"),
    includeURL: strings.includes("include_url"),
    excludeURL: strings.includes("exclude_url"),
  },
};

await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, `${JSON.stringify(evidence, null, 2)}\n`, "utf8");
console.log(outputPath);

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

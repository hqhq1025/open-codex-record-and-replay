#!/usr/bin/env node

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const root = path.resolve(new URL("..", import.meta.url).pathname);
const official = JSON.parse(
  await readFile(
    path.join(root, "evidence", "current", "official-fixture-smoke.json"),
    "utf8",
  ),
);
const open = JSON.parse(
  await readFile(
    path.join(root, "evidence", "current", "open-fixture-smoke.json"),
    "utf8",
  ),
);
const allKinds = [...new Set([...official.kinds, ...open.kinds])].sort();
const comparison = {
  schemaVersion: 1,
  comparedAt: new Date().toISOString(),
  kinds: Object.fromEntries(
    allKinds.map((kind) => [
      kind,
      {
        official: official.kinds.includes(kind),
        open: open.kinds.includes(kind),
      },
    ]),
  ),
  fields: Object.fromEntries(
    Object.keys(official.fieldPresence).map((field) => [
      field,
      {
        official: official.fieldPresence[field],
        open: open.fieldPresence[field],
      },
    ]),
  ),
  privacy: {
    officialSecureInputContainsFixtureValue:
      official.secureInputContainsFixtureValue,
    openSecureInputContainsFixtureValue: open.secureInputContainsFixtureValue,
    officialSecureInputPayloadPresence:
      official.secureInputPayloadPresence,
    openSecureInputPayloadPresence: open.secureInputPayloadPresence,
  },
};
const outputPath = path.join(
  root,
  "evidence",
  "current",
  "fixture-comparison.json",
);
await writeFile(outputPath, `${JSON.stringify(comparison, null, 2)}\n`, "utf8");
console.log(JSON.stringify(comparison, null, 2));

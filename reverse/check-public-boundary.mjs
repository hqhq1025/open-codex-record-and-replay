#!/usr/bin/env node

import { readFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import path from "node:path";

const root = path.resolve(new URL("..", import.meta.url).pathname);
const files = execFileSync("/usr/bin/find", [root, "-type", "f"], {
  encoding: "utf8",
})
  .split(/\r?\n/u)
  .filter(Boolean)
  .filter(
    (file) =>
      ![
        `${path.sep}.git${path.sep}`,
        `${path.sep}.build${path.sep}`,
        `${path.sep}dist${path.sep}`,
        `${path.sep}node_modules${path.sep}`,
      ].some((segment) => file.includes(segment)),
  );
const forbiddenPath = /\/Users\/(?!haoqing\/Documents\/Learning\/computer-use-research\/open-codex-record-and-replay)/u;
const forbiddenContent = [
  /BEGIN (?:RSA |OPENSSH |EC )?PRIVATE KEY/u,
  /\bsk-[A-Za-z0-9_-]{20,}\b/u,
  /\/Users\/[A-Za-z0-9._-]+\//u,
  /synthetic secret/u,
];

for (const file of files) {
  if (forbiddenPath.test(file)) {
    throw new Error(`Unexpected absolute path: ${file}`);
  }
  if (file === new URL(import.meta.url).pathname) continue;
  if (!/\.(?:md|json|mjs|js|ts|swift|sh|txt)$/u.test(file)) continue;
  const text = await readFile(file, "utf8");
  for (const pattern of forbiddenContent) {
    if (pattern.test(text)) {
      throw new Error(`Forbidden content ${pattern} in ${file}`);
    }
  }
}

console.log(`public boundary passed for ${files.length} files`);

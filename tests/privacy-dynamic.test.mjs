import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";

const evidencePath = new URL(
  "../evidence/current/official-privacy-smoke.json",
  import.meta.url,
);

test("official recorder filters excluded apps and private browsing", {
  skip: !existsSync(evidencePath),
}, async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.equal(evidence.assertions.controlRecorded, true);
  assert.equal(evidence.assertions.excludedApplicationNotVisible, true);
  assert.equal(evidence.assertions.excludedApplicationSuppressed, true);
  assert.equal(evidence.assertions.privateBrowsingNotVisible, true);
  assert.equal(evidence.assertions.privateBrowsingSuppressed, true);
});

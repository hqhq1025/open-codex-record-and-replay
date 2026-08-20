import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import test from "node:test";

const syntheticEvidencePath = new URL(
  "../evidence/current/official-privacy-smoke.json",
  import.meta.url,
);
const browserEvidencePath = new URL(
  "../evidence/current/official-browser-privacy-smoke.json",
  import.meta.url,
);

test("spoofed identity and title alone do not trigger official suppression", {
  skip: !existsSync(syntheticEvidencePath),
}, async () => {
  const evidence = JSON.parse(
    await readFile(syntheticEvidencePath, "utf8"),
  );
  assert.equal(evidence.assertions.controlRecorded, true);
  assert.equal(evidence.assertions.excludedApplicationNotVisible, false);
  assert.equal(evidence.assertions.excludedApplicationSuppressed, false);
  assert.equal(evidence.assertions.privateBrowsingNotVisible, false);
  assert.equal(evidence.assertions.privateBrowsingSuppressed, false);
});

test("current official recorder captures Chrome normal and Incognito windows", {
  skip: !existsSync(browserEvidencePath),
}, async () => {
  const evidence = JSON.parse(
    await readFile(browserEvidencePath, "utf8"),
  );
  for (const scenario of ["normal", "incognito"]) {
    assert.ok(evidence.results[scenario].eventCount > 0);
    assert.equal(evidence.results[scenario].suppressedEventCount, 0);
    assert.equal(evidence.results[scenario].containsSyntheticPageValue, true);
  }
  assert.equal(evidence.aggregate.suppressed.eventCount, 0);
});

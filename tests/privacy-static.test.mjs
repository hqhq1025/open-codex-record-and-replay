import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const evidencePath = new URL(
  "../evidence/current/privacy.json",
  import.meta.url,
);

test("official privacy filter exposes all exclusion dispositions", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.equal(evidence.recordFilter.classPresent, true);
  assert.equal(evidence.recordFilter.injectedURLPredicate, true);
  assert.equal(evidence.recordFilter.injectedBrowserPredicate, true);
  assert.ok(Object.values(evidence.recordFilter.dispositions).every(Boolean));
  assert.ok(evidence.excludedApplications.every((entry) => entry.present));
});

test("private browsing detector has bundle-specific title rules", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.equal(evidence.privateBrowsing.requiresBundleIdentifier, true);
  assert.equal(evidence.privateBrowsing.requiresWindowTitle, true);
  for (const family of evidence.privateBrowsing.browserFamilies) {
    assert.equal(family.bundleIdentifiersPresent, true);
    assert.equal(family.markerCountPresent, true);
    assert.equal(family.directMarkerPresent, true);
  }
});

test("Chrome is catalogued as a browser but has no private-title family", async () => {
  const evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  assert.ok(
    evidence.broaderBrowserCatalog.some(
      (entry) => entry.bundleIdentifier === "com.google.Chrome",
    ),
  );
  assert.ok(
    evidence.privateBrowsing.browserFamilies.every(
      (family) =>
        !family.bundleIdentifiers.includes("com.google.Chrome"),
    ),
  );
});

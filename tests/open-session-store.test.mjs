import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { PrivacyFilter } from "../open/privacy-filter.mjs";
import { SessionStore } from "../open/session-store.mjs";

test("open session store writes official-shaped lifecycle and suppression files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "open-record-replay-"));
  const store = new SessionStore({
    rootDirectory: root,
    privacyFilter: new PrivacyFilter({
      isURLBlocked: (url) => url.includes("/private"),
    }),
  });
  try {
    const started = await store.start();
    assert.equal(started.isRecording, true);
    await store.append({
      kind: "keyboard.text_input",
      app: {
        name: "Fixture",
        secureInput: false,
        bundleIdentifier: "org.openrecordreplay.fixture",
      },
      keyboard: { text: "hello" },
    });
    await store.append({
      kind: "keyboard.text_input",
      app: {
        name: "Fixture",
        secureInput: true,
        bundleIdentifier: "org.openrecordreplay.fixture",
      },
      keyboard: { text: "sk-secret-value" },
    });
    const stopped = await store.stop();
    assert.equal(stopped.isRecording, false);
    assert.equal(stopped.endReason, "tool_stopped");
    assert.equal(typeof stopped.suppressedEventsPath, "string");

    const events = (await readFile(stopped.eventsPath, "utf8"))
      .trim()
      .split("\n")
      .map(JSON.parse);
    assert.deepEqual(
      events.map((event) => event.kind),
      ["session.started", "keyboard.text_input", "session.ended"],
    );
    assert.deepEqual(
      events.map((event) => event.id),
      [1, 2, 4],
    );

    const suppressed = (await readFile(
      stopped.suppressedEventsPath,
      "utf8",
    ))
      .trim()
      .split("\n")
      .map(JSON.parse);
    assert.equal(suppressed.length, 1);
    assert.equal(suppressed[0].id, 3);
    assert.equal(suppressed[0].keyboard.text, "[REDACTED_SECRET]");

    const metadata = JSON.parse(await readFile(stopped.metadataPath, "utf8"));
    assert.deepEqual(Object.keys(metadata), [
      "id",
      "eventsPath",
      "startedAt",
      "endedAt",
      "endReason",
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("open session store returns an active session instead of replacing it", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "open-record-replay-"));
  const store = new SessionStore({ rootDirectory: root });
  try {
    const first = await store.start();
    const second = await store.start();
    assert.equal(second.sessionID, first.sessionID);
    await store.stop();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("open privacy filter suppresses excluded apps and private windows", () => {
  const filter = new PrivacyFilter();
  assert.equal(
    filter.classify({
      kind: "window.changed",
      app: { bundleIdentifier: "com.apple.WindowManager" },
    }).channel,
    "suppressed",
  );
  assert.equal(
    filter.classify({
      kind: "window.changed",
      app: { bundleIdentifier: "com.brave.Browser" },
      window: { title: "(In incognito)" },
    }).channel,
    "suppressed",
  );
  assert.equal(
    new PrivacyFilter({ observePrivateBrowsing: true }).classify({
      kind: "window.changed",
      app: { bundleIdentifier: "com.brave.Browser" },
      window: { title: "(In incognito)" },
    }).channel,
    "events",
  );
});

test("native control reasons terminate the active session", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "open-record-replay-"));
  let control;
  const recorder = {
    async start(_onEvent, onControl) {
      control = onControl;
    },
    async stop() {},
  };
  const store = new SessionStore({ rootDirectory: root, recorder });
  try {
    await store.start();
    control("recording_controls_cancelled");
    for (let attempt = 0; attempt < 20; attempt += 1) {
      if (!store.status().isRecording) break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const status = store.status();
    assert.equal(status.isRecording, false);
    assert.equal(status.endReason, "recording_controls_cancelled");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

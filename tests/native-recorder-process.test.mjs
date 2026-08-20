import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import { NativeRecorderProcess } from "../open/native-recorder-process.mjs";

test("native recorder bridge serializes JSONL events and stops cleanly", async () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = (signal) => {
    if (signal === "SIGINT") queueMicrotask(() => child.emit("close", 0));
    return true;
  };
  const recorder = new NativeRecorderProcess({
    executable: "/synthetic/native-recorder",
    spawnProcess: () => child,
  });
  const events = [];
  await recorder.start(async (event) => events.push(event));
  child.stdout.write('{"kind":"window.changed"}\n');
  child.stdout.write('{"kind":"mouse.click","mouse":{"button":"left"}}\n');
  await recorder.stop();
  assert.deepEqual(
    events.map((event) => event.kind),
    ["window.changed", "mouse.click"],
  );
  assert.equal(recorder.child, null);
});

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

test("native recorder bridge routes control messages outside event JSONL", async () => {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => true;
  const recorder = new NativeRecorderProcess({
    executable: "/synthetic/native-recorder",
    spawnProcess: () => child,
  });
  const events = [];
  const controls = [];
  await recorder.start(
    async (event) => events.push(event),
    async (control) => controls.push(control),
  );
  child.stdout.write(
    '{"control":"recording_controls_cancelled"}\n',
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  child.emit("close", 0);
  await recorder.stop();
  assert.deepEqual(events, []);
  assert.deepEqual(controls, ["recording_controls_cancelled"]);
});

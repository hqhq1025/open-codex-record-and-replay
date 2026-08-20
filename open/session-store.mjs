import { randomUUID } from "node:crypto";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { compactEvent, validateEvent } from "./event-schema.mjs";
import { PrivacyFilter } from "./privacy-filter.mjs";

export class SessionStore {
  constructor({
    rootDirectory = path.join(
      os.homedir(),
      ".open-codex-record-and-replay",
      "sessions",
    ),
    maxDurationSeconds = 1800,
    privacyFilter = new PrivacyFilter(),
    recorder = null,
    now = () => new Date(),
  } = {}) {
    this.rootDirectory = rootDirectory;
    this.maxDurationSeconds = maxDurationSeconds;
    this.privacyFilter = privacyFilter;
    this.recorder = recorder;
    this.now = now;
    this.sequence = 0;
    this.active = null;
    this.latest = null;
    this.stopPromise = null;
  }

  async start() {
    if (this.active) return this.status();

    const id = randomUUID().toUpperCase();
    const directoryPath = path.join(this.rootDirectory, id);
    const session = {
      id,
      directoryPath,
      eventsPath: path.join(directoryPath, "events.jsonl"),
      metadataPath: path.join(directoryPath, "session.json"),
      suppressedEventsPath: null,
      startedAt: this.now(),
      endedAt: null,
      endReason: null,
      eventCount: 0,
      suppressedEventCount: 0,
      timer: null,
    };
    await mkdir(directoryPath, { recursive: true });
    this.active = session;
    this.latest = session;
    await this.append({ kind: "session.started" });
    await this.writeMetadata(session);
    try {
      await this.recorder?.start(
        (event) => this.append(event),
        (reason) => {
          queueMicrotask(() => {
            void this.stop(reason);
          });
        },
      );
    } catch (error) {
      await this.append({
        kind: "debug.error",
        diagnostic: { message: error.message },
      });
      await this.stop("tool_stopped");
      throw error;
    }
    session.timer = setTimeout(() => {
      void this.stop("max_duration");
    }, this.maxDurationSeconds * 1000);
    session.timer.unref?.();
    return this.status();
  }

  async append(event) {
    const session = this.requireActive();
    validateEvent(event);
    const classified = this.privacyFilter.classify(event);
    const record = compactEvent({
      id: ++this.sequence,
      timestamp: this.now().toISOString(),
      ...classified.event,
    });
    if (classified.channel === "suppressed") {
      if (!session.suppressedEventsPath) {
        session.suppressedEventsPath = path.join(
          session.directoryPath,
          "suppressed.jsonl",
        );
      }
      await appendFile(
        session.suppressedEventsPath,
        `${JSON.stringify(record)}\n`,
        "utf8",
      );
      session.suppressedEventCount += 1;
    } else {
      await appendFile(session.eventsPath, `${JSON.stringify(record)}\n`, "utf8");
      session.eventCount += 1;
    }
    return record;
  }

  async stop(reason = "tool_stopped") {
    if (this.stopPromise) return this.stopPromise;
    this.stopPromise = this.performStop(reason);
    try {
      return await this.stopPromise;
    } finally {
      this.stopPromise = null;
    }
  }

  async performStop(reason) {
    if (!this.active) return this.status();
    const session = this.active;
    clearTimeout(session.timer);
    await this.recorder?.stop();
    await this.append({ kind: "session.ended" });
    session.endedAt = this.now();
    session.endReason = reason;
    this.active = null;
    await this.writeMetadata(session);
    return this.status();
  }

  status() {
    const session = this.active ?? this.latest;
    if (!session) {
      return {
        isRecording: false,
        maxDurationSeconds: this.maxDurationSeconds,
      };
    }
    return compactEvent({
      isRecording: this.active === session,
      sessionID: session.id,
      sessionDirectoryPath: session.directoryPath,
      eventsPath: session.eventsPath,
      metadataPath: session.metadataPath,
      suppressedEventsPath: session.suppressedEventsPath ?? undefined,
      startedAt: session.startedAt.toISOString(),
      endedAt: session.endedAt?.toISOString(),
      endReason: session.endReason ?? undefined,
      maxDurationSeconds: this.maxDurationSeconds,
    });
  }

  requireActive() {
    if (!this.active) throw new Error("No active Record & Replay session.");
    return this.active;
  }

  async writeMetadata(session) {
    const metadata = compactEvent({
      id: session.id,
      eventsPath: session.eventsPath,
      startedAt: session.startedAt.toISOString(),
      endedAt: session.endedAt?.toISOString(),
      endReason: session.endReason ?? undefined,
    });
    await writeFile(
      session.metadataPath,
      `${JSON.stringify(metadata, null, 2)}\n`,
      "utf8",
    );
  }
}

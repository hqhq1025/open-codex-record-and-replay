import { spawn } from "node:child_process";
import readline from "node:readline";

export class NativeRecorderProcess {
  constructor({ executable, spawnProcess = spawn } = {}) {
    if (!executable) throw new Error("Native recorder executable is required.");
    this.executable = executable;
    this.spawnProcess = spawnProcess;
    this.child = null;
    this.lines = null;
    this.queue = Promise.resolve();
  }

  static fromEnvironment() {
    const executable = process.env.OPEN_RECORD_REPLAY_NATIVE;
    return executable ? new NativeRecorderProcess({ executable }) : null;
  }

  async start(onEvent) {
    if (this.child) throw new Error("Native recorder is already running.");
    const child = this.spawnProcess(this.executable, [], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.child = child;
    this.lines = readline.createInterface({ input: child.stdout });
    this.lines.on("line", (line) => {
      this.queue = this.queue.then(async () => {
        try {
          await onEvent(JSON.parse(line));
        } catch (error) {
          await onEvent({
            kind: "debug.error",
            diagnostic: {
              message: `Native recorder output error: ${error.message}`,
            },
          });
        }
      });
    });
    const startup = await Promise.race([
      new Promise((resolve) => setTimeout(() => resolve("running"), 100)),
      new Promise((resolve) =>
        child.once("exit", (code) => resolve({ exited: code })),
      ),
    ]);
    if (startup !== "running") {
      this.child = null;
      throw new Error(`Native recorder exited during startup: ${startup.exited}`);
    }
  }

  async stop() {
    const child = this.child;
    if (!child) return;
    this.child = null;
    child.kill("SIGINT");
    await Promise.race([
      new Promise((resolve) => child.once("close", resolve)),
      new Promise((resolve) =>
        setTimeout(() => {
          child.kill("SIGTERM");
          resolve();
        }, 2000),
      ),
    ]);
    this.lines?.close();
    this.lines = null;
    await this.queue;
  }
}

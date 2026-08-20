import { spawn } from "node:child_process";
import path from "node:path";
import readline from "node:readline";
import { promptById, renderPrompt } from "./prompt-library.mjs";

export class CodexExecEvaluator {
  constructor({
    executable = "codex",
    models = [],
    runProcess = defaultRunProcess,
    timeoutMs = 300_000,
  } = {}) {
    this.executable = executable;
    this.models = models;
    this.runProcess = runProcess;
    this.timeoutMs = timeoutMs;
  }

  async listModels() {
    return this.models;
  }

  async run({
    prompt,
    promptId,
    eventsPath,
    model,
    progress,
  }) {
    const resolvedPrompt = renderPrompt(
      prompt ?? promptById(promptId),
      { eventsPath },
    );
    const args = [
      "exec",
      "--json",
      "--ephemeral",
      "--ignore-user-config",
      "--skip-git-repo-check",
      "--sandbox",
      "workspace-write",
      "--cd",
      path.dirname(eventsPath),
    ];
    if (model) args.push("--model", model);
    args.push(resolvedPrompt);

    const controller = new AbortController();
    let timer;
    const timeout = new Promise((resolve, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(
          new Error(
            `Codex evaluator timed out after ${this.timeoutMs} ms`,
          ),
        );
      }, this.timeoutMs);
      timer.unref?.();
    });
    let events;
    try {
      events = await Promise.race([
        this.runProcess(this.executable, args, progress, {
          signal: controller.signal,
          timeoutMs: this.timeoutMs,
        }),
        timeout,
      ]);
    } finally {
      clearTimeout(timer);
    }
    const threadID = valueFrom(events, ["thread_id", "threadId"]);
    const turnID = valueFrom(events, ["turn_id", "turnId"]);
    const response = lastAgentMessage(events);
    if (!threadID) throw new Error("Codex app-server did not return a thread id");
    if (!turnID) throw new Error("Codex app-server did not return a turn id");
    if (!response) throw new Error("Codex turn failed");
    return { threadID, turnID, response };
  }
}

async function defaultRunProcess(
  executable,
  args,
  progress,
  { signal } = {},
) {
  const child = spawn(executable, args, {
    stdio: ["ignore", "pipe", "pipe"],
    signal,
  });
  const lines = readline.createInterface({ input: child.stdout });
  const events = [];
  for await (const line of lines) {
    const event = JSON.parse(line);
    events.push(event);
    await progress?.(progressText(event));
  }
  const stderr = await streamText(child.stderr);
  const code = await new Promise((resolve) => child.once("close", resolve));
  if (code !== 0) {
    throw new Error(stderr.trim() || `codex exec exited with status ${code}`);
  }
  return events;
}

function valueFrom(events, keys) {
  for (const event of events) {
    for (const key of keys) {
      if (typeof event[key] === "string") return event[key];
      if (typeof event.params?.[key] === "string") return event.params[key];
    }
  }
  return null;
}

function lastAgentMessage(events) {
  const messages = [];
  for (const event of events) {
    if (
      event.type === "item.completed" &&
      event.item?.type === "agent_message" &&
      typeof event.item.text === "string"
    ) {
      messages.push(event.item.text);
    }
    if (
      event.method === "item/agentMessage/delta" &&
      typeof event.params?.delta === "string"
    ) {
      messages.push(event.params.delta);
    }
  }
  return messages.at(-1) ?? null;
}

function progressText(event) {
  return event.item?.text ?? event.params?.delta ?? event.type ?? event.method ?? "";
}

async function streamText(stream) {
  let result = "";
  for await (const chunk of stream) result += chunk.toString("utf8");
  return result;
}

import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CodexExecEvaluator } from "../open/codex-evaluator.mjs";
import {
  generateReplaySkillDraft,
  materializeSkill,
} from "../open/skill-generator.mjs";

test("offline skill generator turns event JSONL into a reusable draft", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "open-replay-skill-"));
  const eventsPath = path.join(directory, "events.jsonl");
  await writeFile(
    eventsPath,
    [
      {
        id: 1,
        timestamp: "2026-08-20T00:00:00Z",
        kind: "session.started",
      },
      {
        id: 2,
        timestamp: "2026-08-20T00:00:01Z",
        kind: "keyboard.text_input",
        app: { name: "Fixture", secureInput: false },
        window: { title: "Workflow" },
        keyboard: {
          text: "hello",
          target: { role: "AXTextField", label: "Note" },
        },
      },
      {
        id: 3,
        timestamp: "2026-08-20T00:00:02Z",
        kind: "keyboard.submit",
        app: { name: "Fixture", secureInput: false },
        window: { title: "Workflow" },
        keyboard: { target: { role: "AXButton", label: "Save" } },
      },
      {
        id: 4,
        timestamp: "2026-08-20T00:00:03Z",
        kind: "session.ended",
      },
    ].map(JSON.stringify).join("\n") + "\n",
    "utf8",
  );
  try {
    const result = await generateReplaySkillDraft({ eventsPath });
    assert.equal(result.actionCount, 2);
    const draft = await readFile(result.outputPath, "utf8");
    assert.match(draft, /## Replay Steps/u);
    assert.match(draft, /Enter "hello" in Note/u);
    assert.match(draft, /Submit the current input in Save/u);

    const skillPath = await materializeSkill({
      draftPath: result.outputPath,
      destinationDirectory: path.join(directory, "skills"),
      name: "fixture-replay",
      description: "Replay the synthetic Fixture workflow.",
    });
    const skill = await readFile(skillPath, "utf8");
    assert.match(skill, /^---\nname: "fixture-replay"/u);
    assert.match(skill, /# Skill: Replay Recorded Workflow/u);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("Codex evaluator preserves the official result shape", async () => {
  const calls = [];
  const evaluator = new CodexExecEvaluator({
    models: [
      {
        id: "test",
        model: "test",
        displayName: "Test",
        isDefault: true,
        isHidden: false,
      },
    ],
    runProcess: async (executable, args, progress) => {
      calls.push({ executable, args });
      await progress?.("working");
      return [
        { type: "thread.started", thread_id: "thread-1" },
        { type: "turn.started", turn_id: "turn-1" },
        {
          type: "item.completed",
          item: { type: "agent_message", text: "done" },
        },
      ];
    },
  });
  const progress = [];
  assert.equal((await evaluator.listModels()).length, 1);
  const result = await evaluator.run({
    promptId: "create-replay-skill",
    eventsPath: "/tmp/session/events.jsonl",
    model: "test",
    progress: async (message) => progress.push(message),
  });
  assert.deepEqual(result, {
    threadID: "thread-1",
    turnID: "turn-1",
    response: "done",
  });
  assert.equal(calls[0].executable, "codex");
  assert.ok(calls[0].args.includes("--ephemeral"));
  assert.ok(calls[0].args.includes("workspace-write"));
  assert.deepEqual(progress, ["working"]);
});

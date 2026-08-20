export const PROMPTS = [
  {
    id: "describe-activity",
    title: "Describe Activity",
    text:
      "Read {{EVENT_STREAM_PATH}} and summarize the observed workflow and likely goal. Use only recorded evidence and call out ambiguity.",
  },
  {
    id: "suggest-next-actions",
    title: "Suggest Next Actions",
    text:
      "Read {{EVENT_STREAM_PATH}} and return at most three concrete next actions supported by the recording.",
  },
  {
    id: "draft-memory",
    title: "Create Memory MD",
    text:
      "Read {{EVENT_STREAM_PATH}} and write a compact factual memory to {{EVENT_STREAM_DIRECTORY}}/memory.md. Exclude secrets and raw JSON.",
  },
  {
    id: "draft-replay-plan",
    title: "Draft Replay Plan",
    text:
      "Read {{EVENT_STREAM_PATH}} and draft prerequisites, reliable replay steps, verification, and ambiguities. Prefer semantic tools over coordinates.",
  },
  {
    id: "create-replay-skill",
    title: "Create Replay Skill",
    text:
      "Read {{EVENT_STREAM_PATH}} and write a reusable workflow draft to {{EVENT_STREAM_DIRECTORY}}/record-and-replay-skill.md with Summary, Preconditions, Replay Steps, Verification, and Ambiguities.",
  },
];

export function promptById(id) {
  const prompt = PROMPTS.find((candidate) => candidate.id === id);
  if (!prompt) throw new Error(`Unknown Record & Replay prompt: ${id}`);
  return prompt;
}

export function renderPrompt(prompt, { eventsPath, currentDate = new Date() }) {
  const directory = path.dirname(eventsPath);
  return prompt.text
    .replaceAll("{{EVENT_STREAM_PATH}}", eventsPath)
    .replaceAll("{{EVENT_STREAM_DIRECTORY}}", directory)
    .replaceAll("{{CURRENT_DATE}}", currentDate.toISOString().slice(0, 10));
}
import path from "node:path";

import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";

export async function generateReplaySkillDraft({
  eventsPath,
  outputPath = path.join(
    path.dirname(eventsPath),
    "record-and-replay-skill.md",
  ),
}) {
  const events = await readEvents(eventsPath);
  const observed = events.filter(
    (event) => !event.kind.startsWith("session.") && event.kind !== "debug.error",
  );
  const apps = unique(
    observed.map((event) => event.app?.name).filter(Boolean),
  );
  const windows = unique(
    observed.map((event) => event.window?.title).filter(Boolean),
  );
  const actions = observed.map(describeEvent).filter(Boolean);

  const lines = [
    "# Skill: Replay Recorded Workflow",
    "",
    "## Summary",
    "",
    actions.length
      ? `Reproduce the observed ${summarizeApps(apps)} workflow using semantic controls and explicit verification.`
      : "The recording does not contain enough observable actions to define a reliable workflow.",
    "",
    "## Preconditions",
    "",
    ...(apps.length
      ? apps.map((app) => `- ${app} is available.`)
      : ["- Confirm which application should be used."]),
    ...(windows.length
      ? windows.map((window) => `- Open the relevant window: ${window}.`)
      : []),
    "",
    "## Replay Steps",
    "",
    ...(actions.length
      ? actions.map((action, index) => `${index + 1}. ${action}`)
      : ["1. Ask the user for a clearer recording or the missing workflow details."]),
    "",
    "## Verification",
    "",
    "- Confirm the expected final app and window are visible.",
    "- Verify the final semantic state or content instead of relying on pointer coordinates.",
    "",
    "## Ambiguities",
    "",
    ...(collectAmbiguities(observed).length
      ? collectAmbiguities(observed).map((item) => `- ${item}`)
      : ["- None identified from the recorded evidence."]),
    "",
  ];
  await writeFile(outputPath, lines.join("\n"), "utf8");
  return {
    outputPath,
    eventCount: events.length,
    actionCount: actions.length,
    apps,
    windows,
  };
}

export async function materializeSkill({
  draftPath,
  destinationDirectory,
  name,
  description,
}) {
  const draft = await readFile(draftPath, "utf8");
  const skillDirectory = path.join(destinationDirectory, name);
  await mkdir(skillDirectory, { recursive: true });
  const skillPath = path.join(skillDirectory, "SKILL.md");
  const frontmatter = [
    "---",
    `name: ${JSON.stringify(name)}`,
    `description: ${JSON.stringify(description)}`,
    "---",
    "",
  ].join("\n");
  await writeFile(skillPath, `${frontmatter}${draft}`, "utf8");
  return skillPath;
}

async function readEvents(eventsPath) {
  const text = await readFile(eventsPath, "utf8");
  return text
    .split(/\r?\n/u)
    .filter(Boolean)
    .map((line, index) => {
      try {
        return JSON.parse(line);
      } catch (error) {
        throw new Error(`Invalid event JSON at line ${index + 1}: ${error.message}`);
      }
    });
}

function describeEvent(event) {
  const target = targetDescription(event);
  switch (event.kind) {
    case "window.changed":
      return `Bring ${windowDescription(event)} to the foreground.`;
    case "mouse.click":
      return `Activate ${target}.`;
    case "mouse.context_menu":
      return `Open the context menu for ${target}.`;
    case "mouse.drag":
      return `Drag from ${endpointDescription(event.mouse?.origin)} to ${endpointDescription(event.mouse?.destination)}.`;
    case "keyboard.text_input":
      return `Enter ${quoteSafe(event.keyboard?.text)} in ${target}.`;
    case "keyboard.submit":
      return `Submit the current input in ${target}.`;
    case "keyboard.shortcut":
      return `Use the ${event.keyboard?.keyEquivalent ?? "recorded"} shortcut in ${windowDescription(event)}.`;
    case "terminal.value_changed":
      return `Wait for the terminal state in ${windowDescription(event)} to match the recorded result.`;
    case "selection.changed":
      return `Select ${quoteSafe(event.selection?.selectedText)} in ${target}.`;
    default:
      return null;
  }
}

function targetDescription(event) {
  const element =
    event.mouse?.target ??
    event.keyboard?.target ??
    event.selection?.target ??
    null;
  const label = element?.label ?? element?.title ?? element?.roleDescription;
  return label
    ? `${label} in ${windowDescription(event)}`
    : `the recorded control in ${windowDescription(event)}`;
}

function endpointDescription(endpoint) {
  const label =
    endpoint?.element?.label ??
    endpoint?.element?.title ??
    endpoint?.window?.title;
  return label ?? "the recorded semantic target";
}

function windowDescription(event) {
  const app = event.app?.name ?? "the recorded app";
  return event.window?.title ? `${app} / ${event.window.title}` : app;
}

function quoteSafe(value) {
  if (!value || value.includes("[REDACTED_")) return "the recorded value";
  const compact = value.replace(/\s+/gu, " ").trim();
  return JSON.stringify(compact.length > 80 ? `${compact.slice(0, 77)}...` : compact);
}

function collectAmbiguities(events) {
  const ambiguities = [];
  if (events.some((event) => event.app?.secureInput)) {
    ambiguities.push("A secure value was intentionally omitted and must be supplied by the user.");
  }
  if (
    events.some(
      (event) =>
        ["mouse.click", "mouse.context_menu"].includes(event.kind) &&
        !event.mouse?.target,
    )
  ) {
    ambiguities.push("At least one pointer action lacks a semantic accessibility target.");
  }
  if (events.some((event) => event.kind === "debug.error")) {
    ambiguities.push("The recording contains a capture diagnostic that may hide required context.");
  }
  return unique(ambiguities);
}

function summarizeApps(apps) {
  if (!apps.length) return "recorded";
  if (apps.length === 1) return apps[0];
  return `${apps.slice(0, -1).join(", ")} and ${apps.at(-1)}`;
}

function unique(values) {
  return [...new Set(values)];
}

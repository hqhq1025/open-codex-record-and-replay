#!/usr/bin/env node

import { generateReplaySkillDraft } from "./skill-generator.mjs";

const eventsPath = process.argv[2];
if (!eventsPath) {
  console.error("Usage: node open/generate-skill-cli.mjs <events.jsonl>");
  process.exitCode = 2;
} else {
  const result = await generateReplaySkillDraft({ eventsPath });
  console.log(result.outputPath);
}

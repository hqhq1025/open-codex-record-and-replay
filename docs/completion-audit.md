# Completion audit

Date: 2026-08-20

Status legend:

- `verified`: directly reproduced on the current official build.
- `partial`: meaningful evidence exists, but parity is incomplete.
- `missing`: not yet implemented or verified.

| Area | Required completion evidence | Status |
| --- | --- | --- |
| Plugin manifest and packaging | Original manifest, MCP config, Skill contract, open plugin launcher smoke | verified |
| MCP tool surface | Exact schemas, annotations, elicitation, repeated-start reuse, decline errors | verified |
| Native IPC | Framing, API version, request and response structs, deadlines, sender metadata | verified |
| Session lifecycle | Start/status/stop/cancel/auto-stop, one-active-session behavior | partial |
| Storage | Exact directory, five-field session metadata, append-only JSONL, cleanup behavior | verified |
| Event model | All event kinds, nested structures, omission rules, identifiers and timestamps | partial |
| Recorder mechanics | AX observer, event tap, text buffering, selection, drag, URL continuity | partial |
| Privacy filters | SecureField, private browsing, excluded processes, sensitive content behavior | partial: static complete; dynamic probe blocked by locked console |
| Recording controls | Overlay layout, move, cancel/stop behavior, state transitions | partial: official static and open implementation verified; visual interaction pending |
| Evaluator | Model discovery, app-server methods, runtime policy, progress, result and error contracts | partial |
| Prompt library | Prompt identifiers, inputs, outputs, independent clean-room equivalents | verified |
| Skill generation | Draft output, skill-creator handoff, parameterization, validation | verified |
| Open recorder | Independent native implementation with official event shape and connected controls | partial |
| Open MCP/IPC | Compatible three-tool MCP and native v3 request handling | verified |
| Open evaluator | Offline generator plus injectable Codex evaluator with official result shape | verified |
| Controlled parity | Same Fixture actions and structural/value comparison | partial |
| Privacy audit | No raw recordings, secrets, personal paths, or proprietary artifacts in release | verified |
| Fresh-clone verification | Build and tests from an isolated source copy | verified |

Current automated verification: 34 passed and 1 explicitly skipped because the
macOS console was locked. The project is not complete until every row is
`verified`; a skipped dynamic probe is not verification.

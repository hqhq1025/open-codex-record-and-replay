# Recovered Record & Replay protocol

Date: 2026-08-20

Current inspected versions are recorded in `evidence/current/static.json`.

## Plugin boundary

The bundled `record-and-replay` plugin contains:

- A proprietary plugin manifest.
- One MCP server named `event-stream`.
- A launcher that executes `SkyComputerUseClient event-stream mcp`.
- A host instruction Skill that coordinates recording and calls
  `skill-creator` after reading the resulting files.

The plugin does not contain the recorder implementation. Recording, native IPC,
controls, event encoding, and the evaluator are inside the installed Computer
Use application.

## MCP surface

The server identifies itself as `Record & Replay` and exposes exactly:

```text
event_stream_start
event_stream_status
event_stream_stop
```

All three tools accept an empty object. `event_stream_status` is read-only and
idempotent. Start is not idempotent at the annotation level, but its description
states that an already-active session is returned rather than replaced.
This was reproduced dynamically: a second start returned the same session ID
without issuing another elicitation.

The current maximum recording duration is 1800 seconds.
MCP stop produces `tool_stopped`. A direct native stop with
`recording_controls_cancelled` was also reproduced and persisted that end
reason. The automatic 30-minute stop is statically confirmed but has not been
held open for a full dynamic timeout run.

The service stores both an `autoStopTask` and a `recordProcessingTask`. Stop
cancels and clears both. The auto-stop continuation calls
`EventStreamService.stop` with end-reason enum case 4, whose raw value is
`max_duration`.

## Start approval

Before capture, `event_stream_start` sends an MCP `elicitation/create` request.
The metadata identifies:

```text
codex_approval_kind = mcp_tool_call
connector_id = record-and-replay
connector_name = Record & Replay
```

The requested response schema is an empty object. Declining leaves
`isRecording` false.

## Native IPC

The current native API version is recovered from the installed service at
runtime. On the inspected build it is:

```text
CodexComputerUseIPC-3
```

Transport:

1. UTF-8 JSON-RPC 2.0 body.
2. Four-byte little-endian unsigned body length.
3. Unix domain socket in the Computer Use App Group.
4. Maximum accepted frame size used by the probe: 8 MiB.

The common IPC server validates the API version and deadline before dispatch.
It also wraps requests in
`CodexComputerUseTelemetryContext.withCodexTurnMetadata`. The EventStream start
handler snapshots that telemetry context and passes its optional thread ID to
`EventStreamService.start(originatingThreadID:)`. Status and stop directly call
their service methods and do not use sender identity for business behavior.
An expired request returns `-32001 / Request deadline exceeded`. An API
version mismatch returns `-10013` with a client update/relaunch instruction.

Read-only status request:

```json
{
  "method": "request",
  "params": {
    "clientApiVersion": "CodexComputerUseIPC-3",
    "codexTurnMetadata": null,
    "deadlineUnixMilliseconds": 0,
    "requestType": "ComputerUseIPCEventStreamStatusRequest",
    "request": {}
  }
}
```

The session status type contains:

```text
isRecording
sessionID
sessionDirectoryPath
eventsPath
metadataPath
suppressedEventsPath
startedAt
endedAt
endReason
maxDurationSeconds
```

The open counterpart implements the same `CodexComputerUseIPC-3` framing and
the `ping`, EventStream start, status, and stop request types on a separate
configurable Unix socket. Native date fields use Foundation reference-date
seconds, matching the official IPC boundary.

## Storage contract

Live sessions use an application cache directory:

```text
.../Library/Caches/ComputerUse/RecordAndReplay/<UUID>/
  session.json
  events.jsonl
```

The stable session metadata file contains:

```text
id
startedAt
endedAt
endReason
eventsPath
```

## Event vocabulary

Recovered event kinds:

```text
session.started
session.ended
window.changed
mouse.click
mouse.context_menu
mouse.drag
keyboard.text_input
keyboard.submit
keyboard.shortcut
terminal.value_changed
selection.changed
debug.error
```

The nested event model includes app, window, mouse, keyboard, selection, AX
tree, and diagnostic payloads. AX tree modes are `fullTree` and
`diffFromPrevious`.

The exact top-level record fields are:

```text
id, timestamp, kind, app, window, mouse, keyboard, selection, ax, diagnostic
```

Recorder mechanics include a global event tap, frontmost-app tracking, AX
notification observation, full-tree/diff revisions, per-window URL continuity,
mouse-down drag state, delayed text and terminal buffers, debounced AX
notifications, and a final pending-record flush.

## Privacy and suppression

Sensitive or disallowed capture has a separate path:

```text
EventStreamApp.secureInput
EventStreamURLPolicyRecordFilter
EventStreamBlockedCaptureContext
onSuppressedRecordStored
suppressed.jsonl
suppressedEventCount
```

The service also observes private-browsing policy, exposes a blocked-capture
warning in its recording controls, and contains redaction patterns for credit
cards, API keys, AWS access keys, bearer tokens, secrets, passwords, and token
fields. The open implementation must fail closed and keep suppressed records
out of `events.jsonl`.

The URL policy filter exposes four suppression dispositions:

```text
applicationExcluded
privateBrowsingExcluded
urlExcluded
urlPolicyBlocked
```

Default excluded application literals are:

```text
com.apple.WindowManager
com.apple.controlcenter
com.apple.notificationcenterui
com.apple.LocalAuthentication.UIAgent
```

Private browsing is detected by
`PrivateBrowsingIndicators.isPrivateBrowserWindow(bundleIdentifier:title:)`.
It requires both values and has browser-specific title tables for Brave, Edge,
Safari, Safari Technology Preview, Firefox, Firefox Nightly, and DuckDuckGo.
This is narrower than the service's broader web-browser catalog.

Dynamic results on the inspected build:

- A synthetic app signed with an excluded bundle identifier was still recorded.
- A synthetic app signed as Brave with an incognito title was still recorded.
  Bundle identifier and title spoofing alone are therefore insufficient to
  enter the official suppression path.
- Isolated real Chrome normal and Incognito windows were both recorded, with
  zero suppressed records. The Incognito window exposed the localized title
  suffix `Google Chrome（无痕）`, and the synthetic input value was present in
  visible events.
- `com.google.Chrome` exists in the broader browser catalog but not in the
  recovered private-title detector family table. This explains the observed
  Chrome result without claiming that all supported browsers behave the same.

The open filter is deliberately stricter than this observed official behavior:
it treats excluded identities and recognized private-window markers as
suppressed and redacts their payloads.

## Recording controls

The native controls have two synchronized surfaces:

- A non-key, non-main floating panel with elapsed timer, Stop, Discard, and a
  drag handle. It tracks whether the user moved it and observes screen changes.
- A menu-bar status item with the same Stop and Discard actions.

Discard opens an irreversible-action confirmation. Stop and confirmed Discard
enter one shared end handler with different boolean branches, producing
`recording_controls_stopped` or `recording_controls_cancelled` and the host
feedback messages `I'm done recording.` or `I've cancelled recording.`.

The controls observe recording-state, observed-application, and URL-policy
notifications. A warning popover tracks the current warning plus dismissed
warning IDs and tells the user that a disallowed app is excluded from capture.

The open native recorder implements the same control topology: a non-activating
non-key floating panel, elapsed timer, movable surface, menu-bar item, Stop,
and confirmed Discard. Actions feed the shared session state machine and
persist `recording_controls_stopped` or `recording_controls_cancelled`.
The panel and status item were visually verified on a two-display desktop. A
semantic AX smoke presses Stop and Discard, confirms the irreversible Discard
alert, verifies the exact control reason, and requires exit code 0.

## Evaluator and prompt library

The native service exports:

```text
EventStreamCodexPromptLibrary
EventStreamCodexEvaluator
EventStreamCodexModel
EventStreamCodexRunResult
```

Evaluator methods include model listing and an asynchronous run operation over
one events file. The result contains thread ID, turn ID, and response.

The evaluator talks to the local Codex app-server. Recovered request behavior:

```text
model/list { includeHidden: true, limit: 100 }
thread/start
turn/start
turn/completed
item/agentMessage/delta
```

The run method accepts an optional model and an optional asynchronous progress
callback. It starts an ephemeral thread with `approvalPolicy=never` and
`sandbox=workspace-write`, then returns the app-server thread ID, turn ID, and
assembled agent response.

The evaluator constructor requires a caller-supplied timeout. The current build
contains the implementation and prompt library, but no Record & Replay MCP tool
or native IPC request exposes evaluator execution. This is a verified exposure
boundary, not evidence that a hidden invocation succeeds. A real invocation of
this official class cannot be reached through the recovered public Record &
Replay surfaces.

The open evaluator mirrors the recovered result/error shape and enforces an
injected timeout. It is an independent implementation and must not be used as
evidence that the unreachable official run path was dynamically exercised.

Recovered prompt identifiers:

```text
draft-memory
draft-replay-plan
create-replay-skill
```

The skill prompt writes a Markdown draft named
`record-and-replay-skill.md`. The open implementation will use independently
written prompt text preserving only the observable input/output contract.

The nearby `openai-memgen`, medium-reasoning, disabled-feature, and disabled
skills configuration belongs to `SkysightMemoryPipeline` (Computer History),
not `EventStreamCodexEvaluator`. It is explicitly excluded from the recovered
Record & Replay contract.

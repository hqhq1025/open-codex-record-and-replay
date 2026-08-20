# Reverse-engineering methodology

Date: 2026-08-20

## Method

This is a clean-room behavioral reconstruction based on:

1. Public product and plugin behavior.
2. Locally installed plugin metadata and skill instructions.
3. Exported Swift symbols, resource identifiers, entitlements, and selected
   non-sensitive strings from the installed native service.
4. Read-only MCP and native IPC probes.
5. User-authorized, bounded recordings of a synthetic Fixture application.
6. Structural and value-level comparison between the original and independently
   implemented counterpart.
7. Isolated browser profiles with local synthetic pages for privacy behavior.
8. Semantic AX control actions for the open overlay and confirmation flow.

No proprietary source code is copied. The repository does not include the
official executable, signing assets, credentials, raw personal recordings, or
private service endpoints.

Dynamic browser summaries redact every non-fixture window title. Control
smokes retain only control reasons and exit status; recorder events observed
during those tests are not written to the repository.

## Evidence grades

- `direct-static`: exported symbol, manifest, entitlement, or literal contract
  recovered from the installed artifact.
- `direct-dynamic`: observed response or file produced by the running original.
- `controlled-parity`: original and open implementations ran the same synthetic
  action contract and were compared.
- `inference`: mechanism consistent with evidence but not uniquely proven.
- `unknown`: required behavior without sufficient evidence.

## Current inspected build

The reproducible extractor records the current identities in
`evidence/current/static.json`. Do not assume those values remain current after
an application update.

## Clean-room rule

Implementation work must be driven by documented contracts and sanitized
fixtures. Proprietary disassembly output and raw strings remain evidence for
the research side and are not copied into implementation source.

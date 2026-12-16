---
schema_version: 1
id: "feature.children-mcp"
title: "Child conversations, run details and MCP"
kind: "feature"
status: "verified"
summary: "Inspect active child capabilities, tool output and session-scoped server controls in the agent UI."
tags: ["child", "mcp", "run"]
source_paths: ["crates/ide-agent/src/conversation.rs", "crates/ide-agent/src/lib.rs", "crates/ide-agent/src/mcp.rs", "crates/ide-agent/src/native/claude/translate.rs", "crates/ide-agent/src/native/codex/tests.rs", "ui/ide/features/agents/ChildConversation.module.css", "ui/ide/features/agents/ChildConversation.tsx", "ui/ide/features/agents/McpServersPage.tsx", "ui/ide/features/agents/SessionEditor.tsx", "ui/ide/features/agents/SessionInspection.module.css", "ui/ide/features/agents/SessionInspection.tsx", "ui/ide/features/agents/SessionMcp.module.css", "ui/ide/features/agents/SessionMcp.tsx", "ui/ide/features/agents/__tests__/ChildConversation.test.tsx", "ui/ide/features/agents/__tests__/SessionInspection.test.tsx", "ui/ide/features/agents/__tests__/childProcess.test.ts", "ui/ide/features/agents/__tests__/sessionMcp.test.tsx", "ui/ide/features/agents/childProcess.ts", "ui/ide/features/agents/replyActions.ts", "ui/workbench/StatusBarSessionWidget.tsx", "ui/workbench/SubAgentTranscriptDialog.tsx", "ui/workbench/TranscriptMessages.tsx", "ui/workbench/__tests__/StatusBarSessionWidget.test.tsx", "ui/workbench/__tests__/TranscriptMessages.test.tsx"]
related_specs: ["workflow.process-confirmation", "feature.session-usage"]
last_doc_update_at: "2026-12-16T06:52:42+00:00"
last_verified_at: "2026-12-16T06:52:42+00:00"
last_verified_code_commit: "fddf984a47ada4c5c0fffa0c392e270220c3d1e7"
last_source_change_commit: "13016149aa6abbfb91009ca8aecfc27d44ebe27c"
last_source_change_at: "2026-12-16T12:17:12+07:00"
source_fingerprint: "sha256:bb29209dbc9a588e57404bced7ea32f25a8185e00c3633acc4df6c3200e98cd0"
---

# Child conversations, run details and MCP

## Purpose and boundaries

Show what a session reports without routing a child action to its parent or equating server configuration with connection health.

## Observable behavior

- **Children:** render structured messages and tools in wrapper and terminal transcripts. A task-start event or nested activity can reveal an otherwise missing child. **Enable chat** starts off per child. Only a live, steerable native Codex child accepts messages. Keep failed input available and never fall back to sending it to the parent. Terminal-only transcripts remain read-only.
- **Stop:** require an identified, cancellable live Claude or Codex child and confirmation. Never substitute a parent cancellation or guessed PID. Treat stale and unsupported targets as unavailable.
- **Background runs:** open the reported run description for **Run details**. Match its ID or linked execution tool entry, not unrelated output. Missing command or output stays unavailable. If the run disappears, show **No longer running**. Closing the dialog does not stop the run.
- **MCP:** distinguish an unknown configuration, an empty server list and configured names. Expose only advertised controls for this session. Changes may take effect on resume; show rejected changes as errors.
- **Layout:** resize the non-docked changes sidebar with the divider or arrow keys. Show the session's project folder rather than an internal workspace key.

## Code map

- `crates/ide-agent/src/lib.rs`: validates native `message_subagent` and `stop_subagent` targets.
- `ui/ide/features/agents/ChildConversation.tsx`: manages per-child input and opt-in.
- `ui/workbench/SubAgentTranscriptDialog.tsx`: presents the terminal transcript.
- `ui/ide/features/agents/SessionInspection.tsx`: isolates reported output in `RunDetails`.
- `ui/ide/features/agents/SessionMcp.tsx`: displays server configuration and supported controls.

## Verification

`ChildConversation.test.tsx`, `childProcess.test.ts` and Codex native tests exercise targeting. `SessionInspection.test.tsx` covers run isolation and resizing; `sessionMcp.test.tsx` covers configuration states and errors. Real server availability is not inferred from these fixtures.

## Related documentation

- [Confirming a stop or interrupt](../workflows/process-confirmation.md)
- [Context budget, quota readings and suspension](session-usage.md)

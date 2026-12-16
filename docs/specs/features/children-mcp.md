---
schema_version: 1
id: "feature.children-mcp"
title: "Child conversations, run details and MCP"
kind: "feature"
status: "verified"
summary: "Compare session and global MCP servers, inspect tool output and identify live child controls."
tags: ["child", "mcp", "run"]
source_paths: ["crates/ide-agent/src/conversation.rs", "crates/ide-agent/src/lib.rs", "crates/ide-agent/src/mcp.rs", "crates/ide-agent/src/mcp/global.rs", "crates/ide-agent/src/mcp/global/tests.rs", "crates/ide-agent/src/native/claude/translate.rs", "crates/ide-agent/src/native/codex/tests.rs", "crates/ide-app/src/commands/agent.rs", "crates/ide-app/src/commands/mod.rs", "crates/ide-host/src/ops/agent.rs", "ui/ide/bindings.ts", "ui/ide/features/agents/ChildConversation.module.css", "ui/ide/features/agents/ChildConversation.tsx", "ui/ide/features/agents/McpServersPage.tsx", "ui/ide/features/agents/SessionEditor.tsx", "ui/ide/features/agents/SessionInspection.module.css", "ui/ide/features/agents/SessionInspection.tsx", "ui/ide/features/agents/SessionMcp.module.css", "ui/ide/features/agents/SessionMcp.tsx", "ui/ide/features/agents/__tests__/ChildConversation.test.tsx", "ui/ide/features/agents/__tests__/SessionInspection.test.tsx", "ui/ide/features/agents/__tests__/childProcess.test.ts", "ui/ide/features/agents/__tests__/sessionMcp.test.tsx", "ui/ide/features/agents/childProcess.ts", "ui/ide/features/agents/replyActions.ts", "ui/workbench/StatusBarSessionWidget.tsx", "ui/workbench/SubAgentTranscriptDialog.tsx", "ui/workbench/TranscriptMessages.tsx", "ui/workbench/__tests__/StatusBarSessionWidget.test.tsx", "ui/workbench/__tests__/TranscriptMessages.test.tsx"]
related_specs: ["workflow.process-confirmation", "feature.session-usage"]
last_doc_update_at: "2026-12-16T20:14:27+00:00"
last_verified_at: "2026-12-16T20:14:27+00:00"
last_verified_code_commit: "dee8a2d993f940ded7283c708fa4bba4cdd7cee6"
last_source_change_commit: "e4fbd6ae4d2c07f109909de0c078e3ea5e5dd287"
last_source_change_at: "2026-12-16T10:25:23Z"
source_fingerprint: "sha256:bdb8b84b5aaec8f16f4624aaae752397437d06fbbb44c6ddc90047817a7655e6"
---

# Child conversations, run details and MCP

## Purpose and boundaries

Show what a session reports without routing a child action to its parent or equating server configuration with connection health.

## Observable behavior

- **Children:** render structured messages and tools in wrapper and terminal transcripts. A task-start event or nested activity can reveal an otherwise missing child. **Enable chat** starts off per child. Only a live, steerable native Codex child accepts messages. Keep failed input available and never fall back to sending it to the parent. Terminal-only transcripts remain read-only.
- **Stop:** require an identified, cancellable live Claude or Codex child and confirmation. Never substitute a parent cancellation or guessed PID. Treat stale and unsupported targets as unavailable.
- **Background runs:** open the reported run description for **Run details**. Match its ID or linked execution tool entry, not unrelated output. Missing command or output stays unavailable. If the run disappears, show **No longer running**. Closing the dialog does not stop the run.
- **MCP:** distinguish an unknown configuration, an empty server list and configured names. Expose only advertised controls for this session. Changes may take effect on resume; show rejected changes as errors.
- **Agent global config:** opening MCP in a trusted task refreshes the selected agent’s local declarations. Only names and disabled flags are shown. A matching name annotates the session row instead of replacing it; a global-only name is read-only. A missing file is an empty list. Unknown or overridden profiles may be unavailable. An unreadable or invalid file shows a generic error; neither case falls back to a different account.
- **Layout:** resize the non-docked changes sidebar with the divider or arrow keys. Show the session's project folder rather than an internal workspace key.

## Code map

- `crates/ide-agent/src/lib.rs`: validates native `message_subagent` and `stop_subagent` targets.
- `ui/ide/features/agents/ChildConversation.tsx`: manages per-child input and opt-in.
- `ui/workbench/SubAgentTranscriptDialog.tsx`: presents the terminal transcript.
- `ui/ide/features/agents/SessionInspection.tsx`: isolates reported output in `RunDetails`.
- `ui/ide/features/agents/SessionMcp.tsx`: reads on open, discards obsolete results and keeps session edits separate from the global inventory.
- `crates/ide-host/src/ops/agent.rs`: `global_mcp` requires trust and takes a task ID, not a configuration path.
- `crates/ide-agent/src/mcp/global.rs`: verifies native Claude and Codex bindings or supported built-in ACP defaults before reading a bounded JSON or TOML file. Built-ins include Antigravity, Cursor, Copilot and Qwen. No server is started or contacted; arguments, URLs and environment fields are not returned.

## Verification

`ChildConversation.test.tsx`, `childProcess.test.ts` and Codex native tests exercise targeting. `SessionInspection.test.tsx` covers run isolation and resizing; `sessionMcp.test.tsx` covers configuration states and errors. `mcp/global/tests.rs` checks profile binding, disabled entries, redaction and malformed input. Real server availability is not inferred from these fixtures.

## Related documentation

- [Confirming a stop or interrupt](../workflows/process-confirmation.md)
- [Context budget, quota readings and suspension](session-usage.md)

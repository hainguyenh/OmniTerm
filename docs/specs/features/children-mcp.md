---
schema_version: 1
id: "feature.children-mcp"
title: "Child conversations, run details and MCP"
kind: "feature"
status: "verified"
summary: "Compare session and global MCP servers, inspect tool output and identify live child controls."
tags: ["child", "mcp", "run"]
source_paths: ["crates/ide-agent/src/conversation.rs", "crates/ide-agent/src/lib.rs", "crates/ide-agent/src/mcp.rs", "crates/ide-agent/src/mcp/global.rs", "crates/ide-agent/src/mcp/global/tests.rs", "crates/ide-agent/src/mcp/live.rs", "crates/ide-agent/src/native/claude/mcp.rs", "crates/ide-agent/src/native/claude/translate.rs", "crates/ide-agent/src/native/claude/translate/subagents.rs", "crates/ide-agent/src/native/codex/mod.rs", "crates/ide-agent/src/native/codex/tests.rs", "crates/ide-app/src/commands/agent.rs", "crates/ide-app/src/commands/mod.rs", "crates/ide-host/src/ops/agent.rs", "ui/ide/bindings.ts", "ui/ide/features/agents/ChildConversation.module.css", "ui/ide/features/agents/ChildConversation.tsx", "ui/ide/features/agents/InfoNotes.module.css", "ui/ide/features/agents/InfoNotes.tsx", "ui/ide/features/agents/McpServersPage.tsx", "ui/ide/features/agents/OutputBlock.tsx", "ui/ide/features/agents/RunDetails.tsx", "ui/ide/features/agents/SessionEditor.tsx", "ui/ide/features/agents/SessionInspection.module.css", "ui/ide/features/agents/SessionInspection.tsx", "ui/ide/features/agents/SessionMcp.module.css", "ui/ide/features/agents/SessionMcp.tsx", "ui/ide/features/agents/SidebarSplit.module.css", "ui/ide/features/agents/SidebarSplit.tsx", "ui/ide/features/agents/__tests__/ChildConversation.test.tsx", "ui/ide/features/agents/__tests__/SessionInspection.test.tsx", "ui/ide/features/agents/__tests__/SidebarSplit.test.tsx", "ui/ide/features/agents/__tests__/childProcess.test.ts", "ui/ide/features/agents/__tests__/runOutput.test.tsx", "ui/ide/features/agents/__tests__/sessionMcp.test.tsx", "ui/ide/features/agents/activityTitle.ts", "ui/ide/features/agents/childProcess.ts", "ui/ide/features/agents/replyActions.ts", "ui/workbench/StatusBarSessionWidget.tsx", "ui/workbench/SubAgentTranscriptDialog.tsx", "ui/workbench/TranscriptMessages.tsx", "ui/workbench/__tests__/StatusBarSessionWidget.test.tsx", "ui/workbench/__tests__/TranscriptMessages.test.tsx"]
related_specs: ["workflow.process-confirmation", "feature.session-usage"]
last_doc_update_at: "2026-12-25T18:01:30Z"
last_verified_at: "2026-12-25T18:01:30Z"
last_verified_code_commit: "b724c77"
last_source_change_commit: "b724c77a6eb8e814834c50fff567665db2461945"
last_source_change_at: "2026-12-26T00:33:06+07:00"
source_fingerprint: "sha256:e01e116509b84267c167b389fd4c02ca693e2a3331bf4ee7fbeb86a72adf8d43"
---

# Child conversations, run details and MCP

## Purpose and boundaries

Show what a session reports without routing a child action to its parent or equating server configuration with connection health.

## Observable behavior

- **Children:** render structured messages and tools in wrapper and terminal transcripts. A task-start event or nested activity can reveal an otherwise missing child. **Enable chat** starts off per child. Only a live, steerable native Codex child accepts messages. Keep failed input available and never fall back to sending it to the parent. Terminal-only transcripts remain read-only.
- **Subagents at work:** a strip lists each sub-agent that is running or waiting for input, and each background sub-agent that has no card in the conversation. A row names the agent, the sub-agent, its model and its effort, then its latest step. Claude names the model in the sub-agent's messages; its effort comes from the launch, the stream or the sub-agent's transcript. Codex names both at the launch and in the thread's settings. What an agent does not report is left out. In the step, a leading `cd` into the chat's folder is dropped and paths inside that folder read `./child`; other folders stay as they are. Each sub-agent opens its conversation; a background one without a card has its own Stop. A running sub-agent keeps its chat working until it ends. A foreground sub-agent ends with its turn or its parent. A background one ends when it leaves Claude's list. All of them end when the agent process goes or the chat is archived. Codex also ends one when it reports completed or interrupted. Stop also frees a card that has no turn left to interrupt.
- **Stop:** require an identified, cancellable live Claude or Codex child and confirmation. Never substitute a parent cancellation or guessed PID. Treat stale and unsupported targets as unavailable.
- **Background runs:** open the reported run description for **Run details**. Match its ID or linked execution tool entry, not unrelated output. Missing command or output stays unavailable. If the run disappears, show **No longer running**. Closing the dialog does not stop the run. Run details and tool output are in their own file, with scrolling and copy for the output.
- **MCP:** distinguish an unknown configuration, an empty server list and configured names. For a Claude chat that is not archived or paused, OmniTerm connects it on demand, without sending a prompt, so its live servers can be listed. Each server shows its status (**Connected**, **Connecting…**, **Failed**, **Needs sign-in** or **Off**) and a switch. The switch changes the running agent; Claude Code remembers disabled servers per project. Only name, status and scope are returned. A failed change shows an alert naming the server and re-reads the list. Expose only advertised controls for this session.
- **Agent global config:** opening MCP in a trusted task refreshes the selected agent’s local declarations. Only names and disabled flags are shown. A matching name annotates the session row instead of replacing it; a global-only name is read-only. A missing file is an empty list. Unknown or overridden profiles may be unavailable. An unreadable or invalid file shows a generic error; neither case falls back to a different account.
- **Layout:** the non-docked chat sidebar stacks **Changes** and **Session MCP** as two panes. Each collapses to its header and expands again; collapsing the only open pane opens the other. Resize the divider with the pointer or keyboard. Session MCP's explanatory notes sit behind an info button. Show the session's project folder rather than an internal workspace key.

## Code map

- `crates/ide-agent/src/lib.rs`: validates native `message_subagent` and `stop_subagent` targets.
- `ui/ide/features/agents/ChildConversation.tsx`: manages per-child input and opt-in.
- `ui/workbench/SubAgentTranscriptDialog.tsx`: presents the terminal transcript.
- `ui/ide/features/agents/RunDetails.tsx`: shows a background run's description, whether it runs, its command and its output; `OutputBlock.tsx` draws the output.
- `ui/ide/features/agents/SessionInspection.tsx`: session inspection helpers (folder name, changes divider).
- `ui/ide/features/agents/childProcess.ts`: picks the sub-agents still at work and the background ones without a card.
- `ui/ide/features/agents/SessionMcp.tsx`: reads on open, discards obsolete results, toggles live servers and keeps session edits separate from the global inventory.
- `crates/ide-agent/src/mcp/live.rs`: lists and toggles the servers a running agent reports, connecting a Claude chat first when needed.
- `crates/ide-agent/src/native/claude/mcp.rs`: builds Claude Code's `mcp_toggle` request.
- `ui/ide/features/agents/SidebarSplit.tsx`: the stacked Changes and Session MCP panes.
- `ui/ide/features/agents/InfoNotes.tsx`: the info popup for pane notes.
- `crates/ide-host/src/ops/agent.rs`: `global_mcp` requires trust and takes a task ID, not a configuration path.
- `crates/ide-agent/src/mcp/global.rs`: verifies native Claude and Codex bindings or supported built-in ACP defaults before reading a bounded JSON or TOML file. Built-ins include Antigravity, Cursor, Copilot and Qwen. No server is started or contacted; arguments, URLs and environment fields are not returned.

## Verification

`ChildConversation.test.tsx`, `childProcess.test.ts` and Codex native tests exercise targeting. `SessionInspection.test.tsx` covers run isolation and resizing, `runOutput.test.tsx` covers run output; `sessionMcp.test.tsx` covers configuration states, live switches and errors; `SidebarSplit.test.tsx` covers pane collapse. The `mcp/live.rs` test covers parsing of reported servers. `mcp/global/tests.rs` checks profile binding, disabled entries, redaction and malformed input. Real server availability is not inferred from these fixtures.

## Related documentation

- [Confirming a stop or interrupt](../workflows/process-confirmation.md)
- [Context budget, quota readings and suspension](session-usage.md)

---
schema_version: 1
id: "workflow.process-confirmation"
title: "Confirming a stop or interrupt"
kind: "workflow"
status: "verified"
summary: "Trace Yes/No decisions through terminal input, tab actions and wrapper operations."
tags: ["terminal", "interrupt", "confirmation"]
source_paths: ["crates/ide-agent/src/acp/e2e.rs", "crates/ide-agent/src/chat_profiles.rs", "crates/ide-agent/src/import_tests.rs", "crates/ide-agent/src/lib.rs", "crates/ide-agent/src/mcp/global/tests.rs", "crates/ide-agent/src/model.rs", "crates/ide-agent/src/native/claude/cli.rs", "crates/ide-agent/src/native/claude/mod.rs", "crates/ide-agent/src/native/claude/tests.rs", "crates/ide-agent/src/native/codex/mod.rs", "crates/ide-agent/src/native/codex/tests.rs", "crates/ide-agent/src/replay.rs", "crates/ide-agent/src/tests.rs", "crates/ide-app/src/commands/agent.rs", "crates/ide-core/src/process.rs", "crates/ide-core/src/process/session.rs", "crates/ide-core/src/process/session_windows.rs", "crates/ide-host/src/ops/agent.rs", "crates/ide-jsonrpc/src/lib.rs", "crates/ide-jsonrpc/src/session.rs", "ui/components/CloseConfirmModal.tsx", "ui/components/CtrlCHint.tsx", "ui/components/TerminalView.tsx", "ui/components/__tests__/navigation-shell.test.tsx", "ui/components/__tests__/ui-shell.coverage.test.tsx", "ui/components/useMainLayoutSessions.tsx", "ui/ide/bindings.ts", "ui/ide/features/agents/SessionEditor.tsx", "ui/ide/features/agents/__tests__/sessionControls.test.tsx", "ui/ide/features/agents/__tests__/wrapperStop.test.ts", "ui/ide/features/agents/store.ts", "ui/ide/features/debugger/actions.ts", "ui/ide/features/run/ConfigChooser.tsx", "ui/ide/features/run/RunView.tsx", "ui/ide/features/run/index.ts", "ui/ide/features/run/services.tsx", "ui/ide/features/terminal/embedded.ts", "ui/ide/features/terminal/session.ts", "ui/ide/features/terminal/store.ts", "ui/ide/platform/confirmProcessStop.ts", "ui/terminal/__tests__/stopCommand.test.ts", "ui/terminal/__tests__/terminalKeyHandler.test.ts", "ui/terminal/__tests__/terminalStopGuard.test.ts", "ui/terminal/ctrlCGuard.ts", "ui/terminal/stopCommand.ts", "ui/terminal/terminalKeyHandler.ts", "ui/terminal/terminalStopGuard.ts", "ui/workbench/__tests__/sessionTabMenu.test.ts", "ui/workbench/sessions/sessionBridge.ts", "ui/workbench/sessions/sessionClose.ts", "ui/workbench/sessions/sessionTabMenu.ts", "ui/workbench/sessions/usePublishSessionBridge.ts", "ui/workbench/settings/TerminalCtrlCForm.tsx", "ui/workbench/settings/__tests__/settingsPluginsAndTerminal.test.tsx"]
related_specs: ["feature.children-mcp", "feature.session-usage"]
last_doc_update_at: "2026-12-25T17:36:22Z"
last_verified_at: "2026-12-25T18:01:30Z"
last_verified_code_commit: "b724c77"
last_source_change_commit: "b724c77a6eb8e814834c50fff567665db2461945"
last_source_change_at: "2026-12-26T00:33:06+07:00"
source_fingerprint: "sha256:e411514cc9fdc7dae66afbea7338f9610e1506ec589767ac5f899b917f8199b0"
---

# Confirming a stop or interrupt

## Purpose and boundaries

Prevent accidental interrupts from supported OmniTerm controls. A confirmation dialog is not a shell firewall or an operating-system signal interceptor.

## Observable behavior

1. Request a centered **Yes** / **No** decision before interrupting a working terminal, stopping a supported child, or suspending a busy chat. **No** has initial focus. Cancel or Escape leaves the target alone.
2. Treat an active process, remote connection, linked agent or unknown process state conservatively for Ctrl+C. Copying a selection and an idle local shell do not require a stop prompt.
3. On Enter in the normal terminal buffer, recognize complete stop or exit commands at supported prompts. Do not assume arbitrary scripts, aliases and pasted commands can be recognized.
4. During a pending decision, suppress duplicate prompts. Apply approval only to the same target. A changed input line or a reconnected session invalidates the corresponding action. A failed native interrupt does not cause a second Ctrl+C.

The separate Run/Debug tab-close preference can use its own termination dialog.

## Queue and process boundaries

**Send now** is not a stop action. An idle task starts the selected prompt. During a running turn, a supported agent can accept a steer without canceling the turn or stopping children. Native Codex targets the active turn ID. Native Claude requests the next safe tool boundary and waits for a lifecycle receipt, not an immediate interrupt. An unsupported or rejected steer leaves the item queued. Unconfirmed delivery is different from rejection: inspect the transcript before explicitly sending or removing the item. Do not automatically replay it.

**Suspend** acts on the local launches owned by the task. On Windows the boundary is a private job; on Unix it is the launcher’s private process group. Separate sessions, detached services and provider-side work are not covered. Work the agent started on its own (outside a turn OmniTerm started) counts as live work alongside turns and background tasks. If a busy task cannot be safely isolated, report the failure instead of canceling it. **Resume** restores the same local work; a quota hold remains a separate restriction on dispatch. When resuming from a non-quota hold clears a `Limited` status, the task returns to `Running` if the agent is still working on its own, or `Ready` otherwise. If a Windows thread could not be released, retry **Resume** before sending new work. In native Claude, **Stop** also interrupts work the agent started on its own without holding a stop for the next prompt.

One rule says whether a chat is **working**, and every surface reads it: a turn runs, the agent works on its own, or a running sub-agent or a background command that is not ambient is still pending. A chat waiting for your answer, a suspended chat and an archived chat are not working. Sending a message is not blocked by work in progress. Always Awake, the chat header and tab, the Sessions list and the status-bar count use this rule.

Stopping the agent of an idle chat follows a stricter rule: ambient background tasks, commands and other tool calls that have not ended, and unanswered questions also keep its process. It asks for no confirmation, since nothing is running. See [Launch an agent](agent-start.md#observable-behavior).

## Code map

- `ui/ide/platform/confirmProcessStop.ts`: provides the shared confirmation decision.
- `ui/terminal/terminalKeyHandler.ts`: routes selection, interrupt and Enter handling.
- `ui/terminal/terminalStopGuard.ts`: checks the current connection before applying a decision.
- `ui/terminal/stopCommand.ts`: recognizes complete stop commands.
- `ui/ide/features/agents/store.ts`: routes confirmed wrapper operations separately from queued sends.
- `crates/ide-agent/src/lib.rs`: `send_queued_now` and `set_paused` coordinate task state and dispatch.
- `crates/ide-jsonrpc/src/session.rs`: registers launches and serializes process lifetime with pause and resume.
- `crates/ide-core/src/process/session.rs` and `session_windows.rs`: implement platform ownership and suspension.

## Verification

`terminalKeyHandler.test.ts`, `terminalStopGuard.test.ts` and `stopCommand.test.ts` cover terminal decisions and recognized inputs. `wrapperStop.test.ts` covers canceled and accepted wrapper requests. The native agent tests cover steering outcomes, and the JSON-RPC process fixture checks that an unrelated launch continues while the selected group pauses. Verify focus, reconnect and remote Ctrl+C manually on the target desktop.

## Related documentation

- [Child conversations, run details and MCP](../features/children-mcp.md)
- [Context budget, quota readings and suspension](../features/session-usage.md)

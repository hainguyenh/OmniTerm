---
schema_version: 1
id: "workflow.process-confirmation"
title: "Confirming a stop or interrupt"
kind: "workflow"
status: "verified"
summary: "Trace Yes/No decisions through terminal input, tab actions and wrapper operations."
tags: ["terminal", "interrupt", "confirmation"]
source_paths: ["ui/components/CloseConfirmModal.tsx", "ui/components/CtrlCHint.tsx", "ui/components/TerminalView.tsx", "ui/components/__tests__/navigation-shell.test.tsx", "ui/components/__tests__/ui-shell.coverage.test.tsx", "ui/components/useMainLayoutSessions.tsx", "ui/ide/features/agents/SessionEditor.tsx", "ui/ide/features/agents/__tests__/wrapperStop.test.ts", "ui/ide/features/agents/store.ts", "ui/ide/features/debugger/actions.ts", "ui/ide/features/run/ConfigChooser.tsx", "ui/ide/features/run/RunView.tsx", "ui/ide/features/run/index.ts", "ui/ide/features/run/services.tsx", "ui/ide/features/terminal/embedded.ts", "ui/ide/features/terminal/session.ts", "ui/ide/features/terminal/store.ts", "ui/ide/platform/confirmProcessStop.ts", "ui/terminal/__tests__/stopCommand.test.ts", "ui/terminal/__tests__/terminalKeyHandler.test.ts", "ui/terminal/__tests__/terminalStopGuard.test.ts", "ui/terminal/ctrlCGuard.ts", "ui/terminal/stopCommand.ts", "ui/terminal/terminalKeyHandler.ts", "ui/terminal/terminalStopGuard.ts", "ui/workbench/__tests__/sessionTabMenu.test.ts", "ui/workbench/sessions/sessionBridge.ts", "ui/workbench/sessions/sessionClose.ts", "ui/workbench/sessions/sessionTabMenu.ts", "ui/workbench/sessions/usePublishSessionBridge.ts", "ui/workbench/settings/TerminalCtrlCForm.tsx", "ui/workbench/settings/__tests__/settingsPluginsAndTerminal.test.tsx"]
related_specs: ["feature.children-mcp", "feature.session-usage"]
last_doc_update_at: "2026-12-16T09:55:59+00:00"
last_verified_at: "2026-12-16T09:55:59+00:00"
last_verified_code_commit: "1e1f350117b59377081bf5db83bc49f9f73baf1b"
last_source_change_commit: "b16db4dc8c49eea7eebd26c02b27094c61923bf5"
last_source_change_at: "2026-12-16T10:50:30+07:00"
source_fingerprint: "sha256:693ca65ef5462ed2082d9cd9dcb6c594776ea565cf5a34c16cf4e1e28fd3b18b"
---

# Confirming a stop or interrupt

## Purpose and boundaries

Prevent accidental interrupts from supported OmniTerm controls. A confirmation dialog is not a shell firewall or an operating-system signal interceptor.

## Observable behavior

1. Request a centered **Yes** / **No** decision before interrupting a working terminal, stopping a supported child, suspending a busy chat or using **Send now** during a turn. **No** has initial focus. Cancel or Escape leaves the target alone.
2. Treat an active process, remote connection, linked agent or unknown process state conservatively for Ctrl+C. Copying a selection and an idle local shell do not require a stop prompt.
3. On Enter in the normal terminal buffer, recognize complete stop or exit commands at supported prompts. Do not assume arbitrary scripts, aliases and pasted commands can be recognized.
4. During a pending decision, suppress duplicate prompts. Apply approval only to the same target. A changed input line or a reconnected session invalidates the corresponding action. A failed native interrupt does not cause a second Ctrl+C.

The separate Run/Debug tab-close preference can use its own termination dialog.

## Code map

- `ui/ide/platform/confirmProcessStop.ts`: provides the shared confirmation decision.
- `ui/terminal/terminalKeyHandler.ts`: routes selection, interrupt and Enter handling.
- `ui/terminal/terminalStopGuard.ts`: checks the current connection before applying a decision.
- `ui/terminal/stopCommand.ts`: recognizes complete stop commands.
- `ui/ide/features/agents/store.ts`: routes confirmed wrapper operations to their intended targets.

## Verification

`terminalKeyHandler.test.ts`, `terminalStopGuard.test.ts` and `stopCommand.test.ts` cover terminal decisions and recognized inputs. `wrapperStop.test.ts` covers canceled and accepted wrapper requests. Verify focus, reconnect and remote Ctrl+C manually on the target desktop.

## Related documentation

- [Child conversations, run details and MCP](../features/children-mcp.md)
- [Context budget, quota readings and suspension](../features/session-usage.md)

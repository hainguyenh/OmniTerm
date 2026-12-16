# OmniTerm v0.2.1 implementation map

OmniTerm is a desktop terminal, connection manager and IDE. This map covers the workspace, agent and packaging changes for v0.2.1, not the entire codebase. Start with the observed behavior below. Each page maps the behavior to code, tests and manual checks.

## Agent sessions

- [Launch an agent, select a profile and reopen work](workflows/agent-start.md) – Follow AI Session and New Task through the project picker, named Claude profiles, history and worktree selection.
- [Context budget, quota readings and suspension](features/session-usage.md) – Find effective Claude context, 5H and 7D indicators, compaction and dispatch holds in native events and the wrapper.
- [Child conversations, run details and MCP](features/children-mcp.md) – Inspect active child capabilities, tool output and session-scoped server controls in the agent UI.
- [Confirming a stop or interrupt](workflows/process-confirmation.md) – Trace Yes/No decisions through terminal input, tab actions and wrapper operations.

## Projects and desktop controls

- [Private workspace state](architecture/workspace-storage.md) – Look here for folder keys, private data, legacy reads and database contention in ide-core.
- [Index exclusions and scan cancellation](features/indexing.md) – Start in projectIndexing and ide-index for the build template, search masks or Stop Scan.
- [Git projects in the Commit panel](features/commit-projects.md) – Find repository selection, clean rows and commit targeting in the IDE VCS picker.
- [Project, appearance and Always Awake controls](features/workbench-controls.md) – Check titlebar components for icon fills, theme pointer behavior and the Always Awake dialog width.

## Distribution

- [Manual desktop packages and version checks](workflows/packaging.md) – Use the manual-build workflow and release scripts to trace the selected packages, version and Windows logo.

## Reading the evidence

The checks below link behavior to regression suites, not to a claim of full line coverage. Automated fixtures do not certify live accounts, remote hosts, rendered installers or desktop focus. For hands-on scenarios, see `ui/workbench/AGENT_SESSIONS.md`.

| Behavior to check | Automated evidence | Hands-on follow-up |
| --- | --- | --- |
| Private settings survive reopen without new project files | `workspaces.rs`, `workspace_connections_write_tests.rs` | Upgrade a project with legacy files. |
| Ignore build output but retain source files | `indexSettings.test.ts`, `index_exclusions.rs` | Compare ordinary search with **Include ignored files**. |
| Cancel a scan and start again | `stopScan.test.tsx`, `ide-index/src/tests.rs` | Stop during a large initial walk. |
| Clean Git roots stay visible but disabled | `commitProjectPicker.test.tsx` | Switch between two repositories and workspaces. |
| First launch from an empty group; accented populated folders | `SessionsPanel.test.tsx`, `QuickStartProjectSelect.test.tsx` | Collapse, reopen and filter the picker. |
| AI Session mode, explicit agent and unsent draft protection | `agentLauncher.test.ts`, `launchDraft.test.ts` | Start a wrapper beside a running CLI. |
| Named Claude routing, unavailable profiles and resume | `chat_profiles.rs`, `ChatProfilePicker.test.tsx`, `chatProfiles.test.tsx` | Change a profile directory with a picker open. |
| Grouped history, recent activity and unknown-profile opt-in | `HomeEditor.test.tsx` | Compare same-named projects in different paths. |
| Branch selection without changing the current checkout | `HomeEditor.test.tsx`, `worktree` Rust tests | Create an isolated worktree from a disposable branch. |
| Agent-specific submit and unfilled Auto icon | `SubmitButton.test.tsx`, `AutoModeIcon.test.tsx` | Check Start, Queue and Send on light and dark themes. |
| Context detail, effective budget and Compact threshold | `contextMeter.test.tsx`, `wrapperUsage.test.ts`, native Claude replay | Compare with the selected agent's context report. |
| Task-scoped plan windows and profile-matched draft rings | `sessionControls.test.tsx`, `draftQuota.test.tsx` | Verify a live reset and unavailable reading. |
| Private status-line readings, prior output preserved | `claude_bridge_run_tests.rs`, `agy_bridge_install_tests.rs` | Try a custom status line. |
| Suspend, quota hold and explicit retry | `wrapperStop.test.ts`, `wrapperUsage.test.ts` | Exercise a busy turn with a queued prompt. |
| Ctrl+C, complete stop commands and stale confirmations | `terminalStopGuard.test.ts`, `terminalKeyHandler.test.ts`, `stopCommand.test.ts` | Reconnect with an open confirmation. |
| Child targeting, read-only transcripts and opt-in chat | `ChildConversation.test.tsx`, `childProcess.test.ts`, native Codex tests | Compare terminal and wrapper views of a live child. |
| MCP state, selected run output, folder label and sidebar | `sessionMcp.test.tsx`, `SessionInspection.test.tsx` | Verify a provider-supported edit and a run that finishes. |
| Project outline, theme pointer and modal sizing | `workspaceTitleItems.test.tsx`, `themePicker.test.tsx`, `AlwaysAwakeModal.test.tsx` | Check a narrow desktop window. |
| Version, NSIS icon and build format selection | `version:validate`, `app-assets.test.mjs`, `manual-build-workflow.test.mjs` | Inspect the packaged app, installer and uninstaller on Windows. |

The verification commit records the Git baseline at inspection. Source fingerprints also cover the local changes reviewed on that baseline. A new repository-wide inventory should cover the rest of the app before treating this scoped map as a complete baseline.

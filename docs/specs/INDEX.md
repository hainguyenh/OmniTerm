# OmniTerm v0.2.3 implementation map

OmniTerm is a desktop terminal, connection manager and IDE. This map covers the workspace, agent, browser access and settings and packaging changes from v0.2.1 to v0.2.3, not the entire codebase. Start with the observed behavior below. Each page maps the behavior to code, tests and manual checks.

## Agent sessions

- [Launch an agent, select a profile and reopen work](workflows/agent-start.md) – Start a task, create or select a local Claude profile, reopen history, choose a worktree, rewind a chat or stop idle chats.
- [Queued messages, argument hints, rename and rewind in chats](features/agent-chat.md) – Reorder or merge waiting messages, fill skill argument hints, rename a chat, search the rewind list, open run details and check smooth streaming in long chats.
- [Agent completion and input alerts](features/agent-notifications.md) – Choose which chat and terminal events should get your attention, in the app or as system notifications.
- [Chat attachments and path links](workflows/chat-paths.md) – Find files with `@`, reveal folders in Explorer and open a transcript path in an editor.
- [Context budget, quota readings and suspension](features/session-usage.md) – Find effective Claude context, 5H and 7D indicators, used/remaining quota display, muted quota colors, narrow Agent quota panel rows, compaction and dispatch holds in native events and the wrapper.
- [Child conversations, run details and MCP](features/children-mcp.md) – Compare session and global MCP servers, inspect tool output and identify live child controls.
- [Confirming a stop or interrupt](workflows/process-confirmation.md) – Trace Yes/No decisions through terminal input, tab actions and wrapper operations.

## Projects and desktop controls

- [Private workspace state](architecture/workspace-storage.md) – Look here for folder keys, private data, legacy reads and database contention in ide-core.
- [Index exclusions and scan cancellation](features/indexing.md) – Start in projectIndexing and ide-index for the build template, search masks or Stop Scan.
- [Settings window: IDE settings, Git page, scopes and layout](features/settings-window.md) – Hide IDE groups by default, read the six-part Version Control › Git page, and find scope, Reset and narrow-layout rules.
- [Git projects in the Commit panel](features/commit-projects.md) – Find repository selection, clean rows and commit targeting in the IDE VCS picker.
- [Project, appearance and Always Awake controls](features/workbench-controls.md) – Find the TLR paper treatment, titlebar controls, active chat Git context in the status/title bar, theme menu and Always Awake dialog sizing.
- [Freeze report](features/freeze-report.md) – Find freezes over 200 ms, the slow window, Find Action commands and the recorder in `ui/ide/features/perf`.

## Browser access

- [Web Access](features/web-access.md) – Find how a browser signs in, what it may run, how terminals and files are shared and how the phone, tablet and desktop layouts differ.
- [Agents running elsewhere and session names](features/running-elsewhere.md) – Find agents started outside OmniTerm, and how terminal sessions are renamed and named in tabs, the Sessions panel and the terminal dock.

## Distribution

- [Manual desktop packages and version checks](workflows/packaging.md) – See package selection, version checks and the exact-commit release gate.

## Reading the evidence

The checks below link behavior to regression suites, not to a claim of full line coverage. Automated fixtures do not certify live accounts, remote hosts, rendered installers or desktop focus. For hands-on scenarios, see `ui/workbench/AGENT_SESSIONS.md`.

| Behavior to check | Automated evidence | Hands-on follow-up |
| --- | --- | --- |
| Private settings survive reopen without new project files | `workspaces.rs`, `workspace_connections_write_tests.rs` | Upgrade a project with legacy files. |
| Ignore build output but retain source files | `indexSettings.test.ts`, `index_exclusions.rs` | Compare ordinary search with **Include ignored files**. |
| Cancel a scan and start again | `stopScan.test.tsx`, `ide-index/src/tests.rs` | Stop during a large initial walk. |
| Clean Git roots stay visible but disabled | `commitProjectPicker.test.tsx` | Switch between two repositories and workspaces. |
| Launcher and chat folder shortcuts | `paneTabStripActions.test.tsx`, `paneQuickStartFolders.test.tsx`, `sessionControls.test.tsx` | Ctrl+click **+** in a second pane, then check **Open Terminal Here** in a worktree. |
| First launch from an empty group; accented populated folders | `SessionsPanel.test.tsx`, `QuickStartProjectSelect.test.tsx` | Collapse, reopen and filter the picker. |
| AI Session mode, explicit agent and unsent draft protection | `agentLauncher.test.ts`, `launchDraft.test.ts` | Start a wrapper beside a running CLI. |
| Named Claude routing, unavailable profiles and resume | `chat_profiles.rs`, `ChatProfilePicker.test.tsx`, `chatProfiles.test.tsx` | Change a profile directory with a picker open. |
| Grouped history, recent activity and unknown-profile opt-in | `HomeEditor.test.tsx` | Compare same-named projects in different paths. |
| Branch selection without changing the current checkout | `HomeEditor.test.tsx`, `worktree` Rust tests | Create an isolated worktree from a disposable branch. |
| Agent-specific submit and unfilled Auto icon | `SubmitButton.test.tsx`, `AutoModeIcon.test.tsx` | Check Start, Queue and Send on light and dark themes. |
| File references with or without an index | `composerReferences.test.tsx`, `references.rs` | Compare two checkouts containing the same file name. |
| Transcript file and folder links | `transcriptPaths.test.ts`, `agent_path.rs` | Reveal a worktree folder and open a file in an editor. |
| Context detail, effective budget and Compact threshold | `contextMeter.test.tsx`, `wrapperUsage.test.ts`, native Claude replay | Compare with the selected agent's context report. |
| Effort slider and attachment tooltip | `effortSlider.test.tsx`, `composerReferences.test.tsx` | Change profiles before releasing a drag; it should not apply to the new profile. |
| Claude Ultracode request and readback | `ultracode.test.tsx`, `native/claude/tests.rs` | Compare eligible and ineligible native chats; modifying this switch must not change effort. |
| Task-scoped plan windows and profile-matched draft rings | `sessionControls.test.tsx`, `draftQuota.test.tsx` | Verify a live reset and unavailable reading. |
| Private status-line readings, prior output preserved | `claude_bridge_run_tests.rs`, `agy_bridge_install_tests.rs` | Try a custom status line. |
| Steer a queued message without stopping children | `wrapperStop.test.ts`, `ide-agent/src/tests.rs` | Check supported, rejected and unconfirmed delivery. |
| Suspend owned processes, hold quota and retry | `ide-jsonrpc/src/session.rs`, `sessionControls.test.tsx` | Verify a child pauses and an unrelated session keeps running on Windows and Unix. |
| Ctrl+C, complete stop commands and stale confirmations | `terminalStopGuard.test.ts`, `terminalKeyHandler.test.ts`, `stopCommand.test.ts` | Reconnect with an open confirmation. |
| Child targeting, read-only transcripts and opt-in chat | `ChildConversation.test.tsx`, `childProcess.test.ts`, native Codex tests | Compare terminal and wrapper views of a live child. |
| Session and profile MCP server lists, run output and layout | `sessionMcp.test.tsx`, `mcp/global/tests.rs`, `SessionInspection.test.tsx` | Compare one shared name and one disabled global-only server. |
| Skills and effort before the first message | `HomeEditor.test.tsx`, `drafts.rs`, `trust.rs` | Type `/` under a named profile in a trusted project. |
| Rewind, quote and suggested prompt | `rewindMenu.test.tsx`, `quoteSelection.test.tsx`, `promptSuggestion.test.tsx` | Rewind a disposable chat; accept a real suggestion with Tab. |
| Queue order, merging and argument hints | `queuedMessages.test.tsx`, `argumentHint.test.tsx`, `ide-agent` tests | Drag a waiting message on a phone. |
| Rename a chat and search the rewind list | `headerRename.test.tsx`, `rewindList.test.tsx` | Clear a name and check that the original title returns. |
| Stopping the agent of an idle chat | `ide-agent/src/tests.rs`, `notificationSettings.test.ts` | Leave a background command running past the idle time; the agent must stay. |
| Working state for work the agent starts itself | `ide-agent/src/tests.rs`, `native/claude/tests.rs` | Suspend and resume a chat whose background task reports back. |
| Open chats in the Sessions panel | `useSessionsChats.test.tsx`, `SessionsPanelChats.test.tsx` | Hand a chat to a terminal pane and close the pane. |
| System notifications and unread badge | `osNotifications.test.ts`, `unreadBadge.test.ts`, `system_notify.rs` | Use an installed build; compare two windows. |
| Completion and input alerts | `agentNotifications.test.ts`, `agentAlerts.test.ts`, `AgentNotificationSettings.test.tsx` | Check foreground suppression and background taskbar attention. |
| TLR paper styling and theme switching | `terminalPaperTheme.test.tsx` | Compare both variants and a non-TLR theme in the workbench and preview. |
| Web Access sign-in, allowed commands and live sharing | `crates/web-access` tests, `src-tauri/src/web_access` tests, `ide-app/src/web/tests.rs` | Sign in from a second device and compare the certificate fingerprint. |
| Browser layout, terminals and file conflicts | `tests/web/web.test.mjs`, `ui/web/__tests__` | Use a real phone with its on-screen keyboard. |
| QR sign-in and open sessions in the browser | `pairing_tests.rs`, `server_pair_tests.rs`, `publishOpenSessions.test.ts`, `openSessions.test.tsx` | Scan the code with a real phone. |
| Hidden IDE settings, the Git page and theme values | `ideSettings.test.ts`, `vcsSettingsPage.test.tsx`, `settingsTokens.guard.test.ts` | Follow an old page link and switch themes. |
| Project outline, theme pointer and modal sizing | `workspaceTitleItems.test.tsx`, `themePicker.test.tsx`, `AlwaysAwakeModal.test.tsx`, `AwakeStripeButton.test.tsx` | Check a narrow desktop window. |
| Agents outside OmniTerm and session names | `src-tauri/tests/console_mirror.rs`, `src-tauri/src/external_agents/*_tests.rs`, `ui/features/outside-agents/__tests__/`, `session_names_tests.rs`, `ui/workbench/__tests__/sessionNames.test.ts`, `tests/web/flows/elsewhere.mjs` | Rename a session, then compare its tab, the Sessions panel and the terminal dock. |
| **+** starts on the folder open in the pane | `paneQuickStartDefault.test.tsx` | Open **+** beside a worktree chat. |
| Dev copy beside an installed OmniTerm | `free-dev-port.test.mjs`, `dev-instance-config.test.mjs` | Press F5 in VS Code while OmniTerm is open. |
| Cargo target clean-up | `clean-target*.test.mjs` | Run `pnpm clean:target --dry-run`. |
| Exact master CI before release | `release-gate.test.mjs`, `test-gate-workflow.test.mjs` | Confirm reruns, skipped checks and retargeted tags block publication. |
| Version, NSIS icon and build format selection | `version:validate`, `app-assets.test.mjs`, `manual-build-workflow.test.mjs` | Inspect the packaged app, installer and uninstaller on Windows. |
| Freezes recorded privately and capped | `freezes.test.ts`, `freezeFeature.test.ts` | Use a build for a day, then run **Copy Freeze Report**. |
| Only the streaming reply renders again; animations use transforms | `streamedReplies.test.tsx`, `editorZoomWatch.test.tsx`, `quotaStyles.test.ts` | `node tests/perf/chat-stream.mjs` |
| Quota as used or remaining, muted palette and narrow Agent quota panel | `quotaView.test.ts`, `QuotaPanel.test.tsx`, `QuotaPaneLines.test.tsx`, `QuotaProfilesDashboard.test.tsx`, `QuotaStripVertical.test.tsx` | Toggle **Show quota as** and **Colors** in Agent Quota settings. |
| Status and title bar branch follows the focused chat | `activeGitContext.test.tsx`, `StatusBarWidgets.test.tsx` | Focus chats in different repos or worktrees within one workspace. |

The verification commit records the Git baseline at inspection. Source fingerprints also cover the local changes reviewed on that baseline. A new repository-wide inventory should cover the rest of the app before treating this scoped map as a complete baseline.

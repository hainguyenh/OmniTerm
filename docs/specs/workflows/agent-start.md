---
schema_version: 1
id: "workflow.agent-start"
title: "Launch an agent, select a profile and reopen work"
kind: "workflow"
status: "verified"
summary: "Start a task, create or select a local Claude profile, reopen history or choose a worktree."
tags: ["sessions", "profile", "history", "branch"]
source_paths: ["Cargo.lock", "crates/app-core/src/agent_quota/profiles.rs", "crates/ide-agent/Cargo.toml", "crates/ide-agent/src/chat_profiles.rs", "crates/ide-agent/src/chat_profiles/create.rs", "crates/ide-agent/src/chat_profiles/create/settings.rs", "crates/ide-agent/src/chat_profiles/create/tests.rs", "crates/ide-agent/src/lib.rs", "crates/ide-agent/src/model.rs", "crates/ide-agent/src/native/claude/cli.rs", "crates/ide-agent/src/native/claude/context.rs", "crates/ide-agent/src/native/claude/mod.rs", "crates/ide-agent/src/native/claude/settings.rs", "crates/ide-agent/src/native/claude/tests.rs", "crates/ide-agent/src/native/codex/mod.rs", "crates/ide-agent/src/native/codex/tests.rs", "crates/ide-agent/src/native/codex/translate.rs", "crates/ide-agent/src/profile_sessions.rs", "crates/ide-agent/src/provider.rs", "crates/ide-agent/src/tests.rs", "crates/ide-app/src/commands/agent.rs", "crates/ide-app/src/commands/mod.rs", "crates/ide-host/src/ops/agent.rs", "crates/ide-host/src/ops/fs.rs", "crates/ide-host/src/rpc.rs", "crates/ide-host/tests/rpc.rs", "crates/ide-host/tests/trust.rs", "crates/ide-jsonrpc/src/lib.rs", "crates/ide-jsonrpc/src/tests.rs", "ui/components/GeneralSettings.tsx", "ui/components/QuickStartProjectSelect.tsx", "ui/components/SessionsPanel.tsx", "ui/components/SessionsQuickStart.tsx", "ui/components/SessionsTreeView.tsx", "ui/components/__tests__/QuickStartProjectSelect.test.tsx", "ui/components/__tests__/SessionsPanel.test.tsx", "ui/components/__tests__/SessionsPanelMenus.test.tsx", "ui/ide/bindings.ts", "ui/ide/features/agents/ChatFolderActions.tsx", "ui/ide/features/agents/ChatProfilePicker.tsx", "ui/ide/features/agents/ClaudeProfileCreator.module.css", "ui/ide/features/agents/ClaudeProfileCreator.tsx", "ui/ide/features/agents/Composer.module.css", "ui/ide/features/agents/Composer.tsx", "ui/ide/features/agents/ConfigPickers.tsx", "ui/ide/features/agents/DraftConfigPickers.tsx", "ui/ide/features/agents/Home.module.css", "ui/ide/features/agents/HomeEditor.tsx", "ui/ide/features/agents/SessionEditor.tsx", "ui/ide/features/agents/SessionHistory.module.css", "ui/ide/features/agents/SessionHistory.tsx", "ui/ide/features/agents/ExternalSessionHistory.module.css", "ui/ide/features/agents/ExternalSessionHistory.tsx", "ui/ide/features/agents/SessionFolders.tsx", "ui/ide/features/agents/externalGroups.ts", "ui/ide/features/agents/useProfileSessions.ts", "ui/ide/features/agents/SubmitButton.module.css", "ui/ide/features/agents/SubmitButton.tsx", "ui/ide/features/agents/UltracodeControl.tsx", "ui/ide/features/agents/__tests__/AutoModeIcon.test.tsx", "ui/ide/features/agents/__tests__/ChatProfilePicker.test.tsx", "ui/ide/features/agents/__tests__/ClaudeProfileCreator.test.tsx", "ui/ide/features/agents/__tests__/HomeEditor.test.tsx", "ui/ide/features/agents/__tests__/ExternalSessionHistory.test.tsx", "ui/ide/features/agents/__tests__/SessionHistory.test.tsx", "ui/ide/features/agents/__tests__/SubmitButton.test.tsx", "ui/ide/features/agents/__tests__/chatProfiles.test.tsx", "ui/ide/features/agents/__tests__/composerReferences.test.tsx", "ui/ide/features/agents/__tests__/effortSlider.test.tsx", "ui/ide/features/agents/__tests__/launchDraft.test.ts", "ui/ide/features/agents/__tests__/sessionControls.test.tsx", "ui/ide/features/agents/__tests__/ultracode.test.tsx", "ui/ide/features/agents/agentSettings.ts", "ui/ide/features/agents/chatProfiles.ts", "ui/ide/features/agents/chatTerminalFolder.ts", "ui/ide/features/agents/model.ts", "ui/ide/features/agents/profileIdentity.ts", "ui/ide/features/agents/providerOptions.ts", "ui/ide/features/agents/store.ts", "ui/ide/features/agents/useFileReferences.ts", "ui/ide/features/agents/wrapperProfileChoices.ts", "ui/ide/platform/project.ts", "ui/ide/ui/Button.module.css", "ui/ide/ui/List.tsx", "ui/ide/ui/Select.tsx", "ui/ide/ui/icons.tsx", "ui/ide/ui/omniterm/general/agentAuto.svg", "ui/ide/ui/omniterm/general/sidebar.svg", "ui/ide/workbench/ContributedToolbar.tsx", "ui/ide/workbench/contributions.ts", "ui/platform/__tests__/terminalFolder.test.ts", "ui/platform/omnitermActions.ts", "ui/platform/shortcutBindings.ts", "ui/platform/terminalFolder.ts", "ui/utils/__tests__/sessionsTree.test.ts", "ui/utils/sessionQuickStart.ts", "ui/utils/sessionsTree.ts", "ui/utils/useClaudeProfiles.ts", "ui/vite-env.d.ts", "ui/workbench/ShellToolWindows.tsx", "ui/workbench/__tests__/chatViewActions.test.tsx", "ui/workbench/__tests__/paneTabStripActions.test.tsx", "ui/workbench/__tests__/sessionTabsKind.test.ts", "ui/workbench/layout/paneTitleActions.ts", "ui/workbench/sessions/ChatWaitingEditor.tsx", "ui/workbench/sessions/EmptyPaneLauncher.tsx", "ui/workbench/sessions/LaunchModePicker.tsx", "ui/workbench/sessions/PaneQuickStartHost.tsx", "ui/workbench/sessions/__tests__/ChatWaitingEditor.test.tsx", "ui/workbench/sessions/__tests__/EmptyPaneLauncher.test.tsx", "ui/workbench/sessions/__tests__/PaneQuickStartHost.test.tsx", "ui/workbench/sessions/__tests__/agentLauncher.test.ts", "ui/workbench/sessions/__tests__/chatHandover.test.ts", "ui/workbench/sessions/__tests__/paneQuickStartFolders.test.tsx", "ui/workbench/sessions/__tests__/sessionRowMenu.test.ts", "ui/workbench/sessions/agentLauncher.ts", "ui/workbench/sessions/chatHandover.ts", "ui/workbench/sessions/chatViewActions.ts", "ui/workbench/sessions/chatViewMode.ts", "ui/workbench/sessions/chatWaitingInput.ts", "ui/workbench/sessions/focusedTerminal.ts", "ui/workbench/sessions/launchProfiles.ts", "ui/workbench/sessions/paneQuickStartStore.ts", "ui/workbench/sessions/sessionBridge.ts", "ui/workbench/sessions/sessionRowMenu.ts", "ui/workbench/sessions/usePublishSessionBridge.ts"]
related_specs: ["feature.session-usage", "feature.children-mcp", "feature.commit-projects", "feature.workbench-controls", "workflow.chat-paths"]
last_doc_update_at: "2026-12-20T00:00:00Z"
last_verified_at: "2026-12-20T00:00:00Z"
last_verified_code_commit: "2239953"
last_source_change_commit: "223995326391f93a0cba1768ba8b98c0609ffab9"
last_source_change_at: "2026-12-17T12:16:50+07:00"
source_fingerprint: "sha256:3668b3e934901cda179fd4f4a642d9797589bb1edca67c54aa210edc852f4258"
---

# Launch an agent, select a profile and reopen work

## Purpose and boundaries

Start a terminal or a separate wrapper conversation in a trusted project without stopping another CLI. Starting an independent task is distinct from resuming a conversation.

## Observable behavior

In a multi-folder workspace the tab-strip **+** opens the same searchable project picker as **Sessions > +**. Search comes first, followed by Terminal and AI Session, the launch mode and agents, then recent launches. Selecting a folder or pressing Escape returns focus to the project selector. A second Escape closes the picker. The normal one-folder pane shortcut still starts directly.

**Ctrl+click** either **+** to start one shell in the focused pane’s folder. A local session retains its shell and workspace, not its command, and stale session identities fall back to the launcher. An open local file supplies its containing folder; virtual and other non-file tabs do not. A chat supplies the draft project or its task’s working directory, including a worktree. A missing or virtual location falls back to the ordinary launcher rather than borrowing a different pane’s directory. The shortcut does not start a local shell from a remote workbench; ordinary click still opens the usual launcher. Chat launches verify the exact trusted project, linked folder or task-owned worktree with the native host on click. They never start in an imported external folder. **Open Terminal Here** uses only the chat’s verified location; if validation fails or the chat changes while validation is in flight, no terminal starts. These checks do not lock the filesystem after validation. **Toggle Sessions Sidebar** shares the Sessions tool window state and shortcut.

1. Open **Sessions > +**. The searchable project selector starts expanded. Collapsing it lasts for that popup. The scoped workspace’s **All** tab lists enabled project folders even when they have no sessions. Empty folders have muted icons and no empty-state label; populated folder icons use the theme accent. Session-specific filters list only matching groups.
2. Select **AI Session**. An explicit terminal or chat choice overrides the saved default. The ordinary terminal action remains separate. Wrapper support includes native Codex and an installed, signed-in Antigravity CLI with `agy acp` support.
3. Select a supported profile before starting. Native Claude can use discovered configuration directories under `~/.claude-<name>` or `~/claude-profiles/<name>`. The fresh Claude composer always offers **Default profile** and lists verified configurations before Start. Discovered shell launcher names are visible as disabled **Terminal only** rows in Wrapper Chat; start those through **Terminal CLI**. Even when a launcher and a configuration share a name, a selectable **Config profile** is independently verified and never runs the launcher. Directory discovery is not login verification. Reopening the same launch target retains an unsent draft. Launching a different target must not silently move that draft. Switching a populated draft to another profile requires confirmation.
4. For a Git project, **Use worktree** starts off. Choosing a different local branch asks to use it as a new worktree base. Cancel leaves the selection alone. Accepting does not check out a branch in the current folder. Creation waits for **Start**. A missing selected base blocks worktree start until corrected.
5. Under the prompt, search **Current folder** or **All** workspace folders by session, agent or path. Group by original project and sort with the **Recent** or **Name** icon. The icons have accessible names and tooltips. Recent uses the latest opened, updated or created timestamp, with a bounded record of 512 opens. The default view can include recognized defaults across providers. Unverified tasks require explicit opt-in and carry an **Unknown profile** label. Named views require the selected provider and matching profile binding. Windows drive-letter case and path separators may differ in a saved record; matching still requires a root in the selected trusted workspace.
6. **Model** and **Mode** appear before the first turn. For Claude, **Mode** preselects Claude's real **Auto**; other agents list an unset choice named for the agent, such as **Codex default**. Native Codex can list models using its initialized app server without starting a thread or sending a prompt. Recent matching native wrapper tasks may provide options for their verified configuration only. When options are unavailable, show **Provider Default** rather than offering unverified choices. Uninstalled providers remain visible but cannot be selected. Starting a task uses the selected project and configuration. The submit control distinguishes Claude's return arrow from other agents' upward arrow; its accessible label identifies Start, Send or Queue. Auto uses an unfilled single-color icon.

In a connected native Claude chat, open **Model & effort settings → Request Ultracode**. This switch asks Claude to plan workflows for substantive tasks from the next turn. It leaves the effort slider alone. The switch reflects Claude’s request flag, not a running workflow; hover for details if the effective setting differs. The switch is absent before connection, on Claude Code versions before 2.1.284, on models without `xhigh` support, and when Claude does not confirm workflow eligibility. Changing it never starts a CLI, changes a profile, or saves a default for another session.

Type `@` in the prompt to find files and folders under the selected project. See [Chat attachments and path links](chat-paths.md) for unindexed projects and worktrees.

**Previous sessions** are grouped by folder. The first group starts open and the others start collapsed; a search opens every group. Each row and folder header has a delete button that appears on hover. Deleting a chat task uses the usual task delete dialog. Deleting a terminal profile session removes its Claude transcript or Codex rollout, and only a session with a UUID ID that OmniTerm did not import can be deleted. Deleting a folder asks once; its project files and worktree folders are kept.

**Show Chat** on a local Claude terminal with no known transcript opens a non-restored waiting view. It sends nothing and leaves the terminal running. Return and send the first message there before switching an existing conversation. A separate draft is offered only for the trusted, still-open launch folder and requires an explicit profile choice.

## Create a local Claude profile

In a trusted local desktop project with Claude installed, open a new Claude chat and select **Chat profile → Create Claude profile…**. Use 1–40 ASCII letters, digits or underscores, starting with a letter or digit. The destination is fixed at `~/.claude-<name>`. The action is unavailable in remote windows, non-Claude sessions and untrusted projects.

**Start empty** writes an empty settings object. Alternatively choose an existing named configuration to copy only known display and model preferences and specific boolean flags. No sign-in data, arbitrary strings, shell commands, environment, permissions, hooks, MCP entries or history are transferred. Use **Copy sign-in command** and run it yourself in PowerShell on Windows or a POSIX shell elsewhere. This does not install a terminal launcher, change PATH or start a session.

**Use profile** becomes available only when a fresh registry scan returns the exact created binding. It selects the profile for the unsent draft; switching a populated draft still requires confirmation. Closing without switching retains the old selection. If creation fails after making a directory, inspect the folder before retrying. The app does not delete a partially created folder or replace an existing one.

## Interfaces and data

The desktop-only `create_claude_profile` command takes a suffix and an optional source ID and binding pair, never a path. The local host checks trust and the native Claude route. It rejects account overrides and case-insensitive collisions in both profile locations, limits reads to a bounded regular `settings.json`, refuses redirected inputs and creates a new file exclusively. It returns only the newly verified public profile. No remote command was added.

The native Claude adapter checks `get_settings.applied.ultracodeAvailable` and `ultracodeRequested` before offering the switch. It sends a boolean `ultracode` via [applyFlagSettings](https://code.claude.com/docs/en/agent-sdk/typescript#applyflagsettings), then reads back the request separately from `applied.ultracode`. Missing capability or conflicting workflow policy fails closed. Model and workflow settings changes are serialized within the live Claude session. A stop or reconnect discards stale results and never copies the request to a replacement session. Changing the switch does not answer a pending permission prompt. Check the recorded and fake-provider cases in `native/claude/tests.rs` and the picker in `ultracode.test.tsx`.

The trusted host validates project roots. `list_agent_chat_profiles` exposes names and opaque configuration bindings, not credentials or raw directories. `agent_create` validates a named selection against current discovery. A task retains its launch configuration through resume and fork. A missing or rebound directory must not silently select the default. A cached terminal session ID is reusable only for the same process ID, start time and configuration directory observed in a fresh scan.

In task metadata a confirmed default has explicit nulls for both fields, a named configuration has an ID and a binding key, and an unknown identity omits the fields. On Windows the directory proof uses a volume and file ID; Unix uses device and inode. Missing proof for a named profile prevents launch, including relaunch from a retained session. A known authentication or backend override at launch blocks use of a named configuration. The binding identifies a configuration directory, not the person signed in there.

## Code map

- `ui/ide/features/agents/ClaudeProfileCreator.tsx`: validates input and offers explicit copy and selection actions.
- `crates/ide-app/src/commands/agent.rs`: checks the local project before calling the profile manager.
- `crates/ide-agent/src/chat_profiles/create.rs` and `create/settings.rs`: validate the source binding, pin directory handles, filter settings and recheck discovery.
- `ui/workbench/sessions/focusedTerminal.ts`: resolves the focused tab and delegates local terminals to their own session bridge.
- `ui/ide/features/agents/ChatFolderActions.tsx`: exposes the Sessions action and explicit chat-folder launch without sending input.
- `ui/ide/features/agents/chatTerminalFolder.ts`: validates the current trusted draft member or asks the native host to resolve the task’s canonical folder.
- `ui/components/SessionsQuickStart.tsx`: shows project, terminal and AI Session actions.
- `ui/workbench/sessions/agentLauncher.ts`: routes explicit modes and protects a pending draft.
- `ui/ide/features/agents/wrapperProfileChoices.ts`: keeps verified account choices distinct from informational launcher names.
- `ui/workbench/sessions/ChatWaitingEditor.tsx`: displays a passive waiting view and an explicit independent draft chooser.
- `ui/workbench/sessions/chatHandover.ts`: validates the source identity before reusing a cached conversation ID.
- `ui/ide/features/agents/HomeEditor.tsx`: combines the project, branch, worktree and agent controls.
- `ui/ide/features/agents/DraftConfigPickers.tsx`: shows truthful model and mode choices before Start without borrowing another profile's options.
- `ui/ide/features/agents/ConfigPickers.tsx`: lists the agent’s effort levels in provider order. Drag to preview and release to apply once, click the track or a level, or use arrows, Home and End. Cancelling a drag leaves the setting unchanged.
- `ui/ide/features/agents/SessionHistory.tsx`: filters, groups and orders existing tasks, and deletes them.
- `ui/ide/features/agents/ExternalSessionHistory.tsx`, `SessionFolders.tsx`, `externalGroups.ts` and `useProfileSessions.ts`: list and group terminal profile sessions.
- `crates/ide-agent/src/profile_sessions.rs`: lists, imports and deletes terminal profile transcripts by session UUID.
- `ui/ide/features/agents/profileIdentity.ts`: requires the same named binding or a confirmed default.
- `ui/ide/features/agents/store.ts`: keeps draft options and dispatches task creation.
- `crates/ide-host/src/ops/agent.rs`: enforces host trust and root checks.
- `crates/ide-agent/src/chat_profiles.rs`: validates the profile configuration at launch and reuse.

## Verification

`ClaudeProfileCreator.test.tsx` exercises validation, explicit selection after a fresh scan, stale bindings and failed creation. `HomeEditor.test.tsx` covers draft retention, confirmation and no automatic launch. Rust `chat_profiles::create::tests` uses temporary roots for account routing, name collisions, file safety and filtered preferences.

`effortSlider.test.tsx` verifies pointer, click and keyboard input, including discarding an uncommitted drag when the active chat or draft profile changes. `composerReferences.test.tsx` checks accessible attachment tooltips. `SessionHistory.test.tsx` covers folder open state and delete confirmation; `ExternalSessionHistory.test.tsx` covers terminal session folders and import.

Exercise `SessionsPanel.test.tsx`, `SessionsPanelMenus.test.tsx`, `launchDraft.test.ts`, `HomeEditor.test.tsx`, `ChatProfilePicker.test.tsx` and `chatProfiles.test.tsx`. `chatViewActions.test.tsx`, `ChatWaitingEditor.test.tsx` and `chatHandover.test.ts` check that the waiting state sends nothing, an independent draft requires explicit selection, and an existing session attaches under its own validated configuration. Native profile fixtures cover missing and rebound directories. Check real login, agent availability and branch creation separately on a disposable project.

Test the **Open Terminal Here** action with a trusted draft folder and
an existing worktree, then try a virtual tab and a same-named folder on a
remote host. Neither remote panes nor targets that became stale while
validation was running should open a local shell. The native trust fixture
covers the exact-root draft route.

## Related documentation

- [Context budget, quota readings and suspension](../features/session-usage.md)
- [Child conversations, run details and MCP](../features/children-mcp.md)
- [Git projects in the Commit panel](../features/commit-projects.md)
- [Project, appearance and Always Awake controls](../features/workbench-controls.md)

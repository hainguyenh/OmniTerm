---
schema_version: 1
id: "workflow.agent-start"
title: "Launch an agent, select a profile and reopen work"
kind: "workflow"
status: "verified"
summary: "Follow AI Session and New Task through the project picker, named Claude profiles, history and worktree selection."
tags: ["sessions", "profile", "history", "branch"]
source_paths: ["Cargo.lock", "crates/app-core/src/agent_quota/profiles.rs", "crates/ide-agent/Cargo.toml", "crates/ide-agent/src/chat_profiles.rs", "crates/ide-agent/src/lib.rs", "crates/ide-agent/src/model.rs", "crates/ide-agent/src/native/claude/cli.rs", "crates/ide-agent/src/native/claude/mod.rs", "crates/ide-agent/src/native/claude/tests.rs", "crates/ide-agent/src/provider.rs", "crates/ide-app/src/commands/agent.rs", "crates/ide-app/src/commands/mod.rs", "crates/ide-host/src/ops/agent.rs", "crates/ide-host/src/rpc.rs", "crates/ide-host/tests/rpc.rs", "ui/components/GeneralSettings.tsx", "ui/components/QuickStartProjectSelect.tsx", "ui/components/SessionsPanel.tsx", "ui/components/SessionsQuickStart.tsx", "ui/components/SessionsTreeView.tsx", "ui/components/__tests__/QuickStartProjectSelect.test.tsx", "ui/components/__tests__/SessionsPanel.test.tsx", "ui/components/__tests__/SessionsPanelMenus.test.tsx", "ui/ide/bindings.ts", "ui/ide/features/agents/ChatProfilePicker.tsx", "ui/ide/features/agents/ConfigPickers.tsx", "ui/ide/features/agents/Home.module.css", "ui/ide/features/agents/HomeEditor.tsx", "ui/ide/features/agents/SessionHistory.module.css", "ui/ide/features/agents/SessionHistory.tsx", "ui/ide/features/agents/SubmitButton.module.css", "ui/ide/features/agents/SubmitButton.tsx", "ui/ide/features/agents/__tests__/AutoModeIcon.test.tsx", "ui/ide/features/agents/__tests__/ChatProfilePicker.test.tsx", "ui/ide/features/agents/__tests__/HomeEditor.test.tsx", "ui/ide/features/agents/__tests__/SubmitButton.test.tsx", "ui/ide/features/agents/__tests__/chatProfiles.test.tsx", "ui/ide/features/agents/__tests__/launchDraft.test.ts", "ui/ide/features/agents/agentSettings.ts", "ui/ide/features/agents/chatProfiles.ts", "ui/ide/features/agents/profileIdentity.ts", "ui/ide/features/agents/store.ts", "ui/ide/platform/project.ts", "ui/ide/ui/Button.module.css", "ui/ide/ui/icons.tsx", "ui/ide/ui/omniterm/general/agentAuto.svg", "ui/utils/__tests__/sessionsTree.test.ts", "ui/utils/sessionQuickStart.ts", "ui/utils/sessionsTree.ts", "ui/workbench/__tests__/sessionTabsKind.test.ts", "ui/workbench/sessions/EmptyPaneLauncher.tsx", "ui/workbench/sessions/LaunchModePicker.tsx", "ui/workbench/sessions/__tests__/EmptyPaneLauncher.test.tsx", "ui/workbench/sessions/__tests__/agentLauncher.test.ts", "ui/workbench/sessions/__tests__/sessionRowMenu.test.ts", "ui/workbench/sessions/agentLauncher.ts", "ui/workbench/sessions/chatViewMode.ts", "ui/workbench/sessions/launchProfiles.ts", "ui/workbench/sessions/sessionRowMenu.ts"]
related_specs: ["feature.session-usage", "feature.children-mcp", "feature.commit-projects", "feature.workbench-controls"]
last_doc_update_at: "2026-12-16T07:48:24+00:00"
last_verified_at: "2026-12-16T07:48:24+00:00"
last_verified_code_commit: "cd42a9b7dd053e5207bdf1475d4460e57cba541b"
last_source_change_commit: "fddf984a47ada4c5c0fffa0c392e270220c3d1e7"
last_source_change_at: "2026-12-16T13:09:41+07:00"
source_fingerprint: "sha256:f77c1661bfdb83f6c71ffdc26a8e1c9e094064c4cc25565fe787cfce982df3db"
---

# Launch an agent, select a profile and reopen work

## Purpose and boundaries

Start a terminal or a separate wrapper conversation in a trusted project without stopping another CLI. Starting an independent task is distinct from resuming a conversation.

## Observable behavior

1. Open **Sessions > +**. The searchable project selector starts expanded. Collapsing it lasts for that popup. The scoped workspace’s **All** tab lists enabled project folders even when they have no sessions. Empty folders have muted icons and no empty-state label; populated folder icons use the theme accent. Session-specific filters list only matching groups.
2. Select **AI Session**. An explicit terminal or chat choice overrides the saved default. The ordinary terminal action remains separate. Wrapper support includes native Codex and an installed, signed-in Antigravity CLI with `agy acp` support.
3. Select a supported profile before starting. Native Claude can use discovered configuration directories under `~/.claude-<name>` or `~/claude-profiles/<name>`. Shell aliases alone are terminal launchers. Directory discovery is not login verification. Reopening the same launch target retains an unsent draft. Launching a different target must not silently move that draft. Switching a populated draft to another profile requires confirmation.
4. For a Git project, **Use worktree** starts off. Choosing a different local branch asks to use it as a new worktree base. Cancel leaves the selection alone. Accepting does not check out a branch in the current folder. Creation waits for **Start**. A missing selected base blocks worktree start until corrected.
5. Under the prompt, search **Current folder** or **All** workspace folders by session, agent or path. Group by original project and sort with the **Recent** or **Name** icon. The icons have accessible names and tooltips. Recent uses the latest opened, updated or created timestamp, with a bounded record of 512 opens. The default view can include recognized defaults across providers. Unverified tasks require explicit opt-in and carry an **Unknown profile** label. Named views require the selected provider and matching profile binding.
6. Starting a task uses the selected project and configuration. The submit control distinguishes Claude's return arrow from other agents' upward arrow; its accessible label identifies Start, Send or Queue. Auto uses an unfilled single-color icon.

## Interfaces and data

The trusted host validates project roots. `list_agent_chat_profiles` exposes names and opaque configuration bindings, not credentials or raw directories. `agent_create` validates a named selection against current discovery. A task retains its launch configuration through resume and fork. A missing or rebound directory must not silently select the default.

In task metadata a confirmed default has explicit nulls for both fields, a named configuration has an ID and a binding key, and an unknown identity omits the fields. On Windows the directory proof uses a volume and file ID; Unix uses device and inode. Missing proof for a named profile prevents launch, including relaunch from a retained session. A known authentication or backend override at launch blocks use of a named configuration. The binding identifies a configuration directory, not the person signed in there.

## Code map

- `ui/components/SessionsQuickStart.tsx`: shows project, terminal and AI Session actions.
- `ui/workbench/sessions/agentLauncher.ts`: routes explicit modes and protects a pending draft.
- `ui/ide/features/agents/HomeEditor.tsx`: combines the project, branch, worktree and agent controls.
- `ui/ide/features/agents/SessionHistory.tsx`: filters, groups and orders existing tasks.
- `ui/ide/features/agents/profileIdentity.ts`: requires the same named binding or a confirmed default.
- `ui/ide/features/agents/store.ts`: keeps draft options and dispatches task creation.
- `crates/ide-host/src/ops/agent.rs`: enforces host trust and root checks.
- `crates/ide-agent/src/chat_profiles.rs`: validates the profile configuration at launch and reuse.

## Verification

Exercise `SessionsPanel.test.tsx`, `SessionsPanelMenus.test.tsx`, `launchDraft.test.ts`, `HomeEditor.test.tsx`, `ChatProfilePicker.test.tsx` and `chatProfiles.test.tsx`. Native profile fixtures cover missing and rebound directories. Check real login, agent availability and branch creation separately on a disposable project.

## Related documentation

- [Context budget, quota readings and suspension](../features/session-usage.md)
- [Child conversations, run details and MCP](../features/children-mcp.md)
- [Git projects in the Commit panel](../features/commit-projects.md)
- [Project, appearance and Always Awake controls](../features/workbench-controls.md)

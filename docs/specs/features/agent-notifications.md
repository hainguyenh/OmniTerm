---
schema_version: 1
id: "feature.agent-notifications"
title: "Agent completion and input alerts"
kind: "feature"
status: "verified"
summary: "Choose which chat and terminal events should get your attention."
tags: ["notifications", "agent", "settings", "terminal"]
source_paths: ["crates/ide-agent/src/acp/mod.rs", "crates/ide-agent/src/acp/tests.rs", "crates/ide-agent/src/lib.rs", "crates/ide-agent/src/model.rs", "crates/ide-agent/src/tests.rs", "ui/ide/bindings.ts", "ui/ide/features/agents/__tests__/agentNotifications.test.ts", "ui/ide/features/agents/store.ts", "ui/ide/features/settings/pages/AgentNotificationSettings.tsx", "ui/ide/features/settings/pages/Behavior.module.css", "ui/ide/features/settings/pages/__tests__/AgentNotificationSettings.test.tsx", "ui/ide/features/settings/model/behaviorSchema.ts", "ui/ide/features/settings/pages/behavior.tsx", "ui/ide/workbench/agentNotifications.ts", "ui/ide/workbench/notificationStore.ts", "ui/terminal/__tests__/agentAlerts.test.ts", "ui/terminal/agentAlerts.ts", "ui/utils/terminalStream.ts", "crates/ide-core/src/settings.rs"]
related_specs: ["workflow.agent-start", "workflow.process-confirmation"]
last_doc_update_at: "2026-12-20T00:00:00Z"
last_verified_at: "2026-12-20T00:00:00Z"
last_verified_code_commit: "2239953"
last_source_change_commit: "223995326391f93a0cba1768ba8b98c0609ffab9"
last_source_change_at: "2026-12-17T12:16:50+07:00"
source_fingerprint: "sha256:a39f2ec05737df04e277d08d29f736175f851eac90e51de6cf540cf494e9b535"
---

# Agent completion and input alerts

## Choose when to be notified

Go to **Settings > Appearance & Behavior > Notifications > AI agents**. The two rows are independent for each column. For example, for terminal alerts about decisions only, check **AI terminal > Needs your input** and leave **Agent finished** off. Changing this does not affect the chat wrapper.

- **Chat wrapper** inherits **External Tools** preferences until you change a specific event.
- **AI terminal** alerts are on until you turn an event off. An unset event follows the External Tools group, so turning that group off also silences it.
- Global balloon and sound preferences still apply; sound is on by default. An enabled event can request taskbar attention while OmniTerm is in the background. These alerts use fixed labels rather than command output, transcripts or chat titles.

## What triggers a notice

The chat wrapper uses structured task changes for input and a confirmed end of the final turn for completion. Completion does not mean every background job has stopped. Reopening a ready conversation, canceling a turn or seeing a paused task does not mean the work finished. A task already in view does not need a duplicate popup.

An AI terminal has no universal completion event. For a connected local agent, OmniTerm inspects a short section of the rendered terminal after live writes. A recognized approval prompt can signal input. Completion requires a transition from a working indicator to a recognized ready prompt. A different CLI layout can lead to missed alerts. A quiet process, ordinary shell, SSH connection or replayed output is not a completion signal.

## Code map

- `ui/ide/features/settings/pages/AgentNotificationSettings.tsx`: writes the four choices to `notifications.groups`.
- `ui/ide/workbench/agentNotifications.ts`: applies event and surface preferences, generic labels and background attention.
- `ui/ide/workbench/notificationStore.ts`: plays the sound and shows balloons for a group's effective preference.
- `ui/ide/features/settings/model/behaviorSchema.ts` and `crates/ide-core/src/settings.rs`: default balloon and sound settings.
- `crates/ide-agent/src/lib.rs`, `model.rs` and `ui/ide/features/agents/store.ts`: distinguish a successful turn from a transition to idle.
- `ui/terminal/agentAlerts.ts` and `ui/utils/terminalStream.ts`: sample the bottom of a live agent screen, not scrollback or restored text.

## Verification

`AgentNotificationSettings.test.tsx`, `agentNotifications.test.ts` and `agentAlerts.test.ts` cover preferences, wrapper events and terminal transitions. Test completion, prompts and cancellation separately. Check that the defaults and any opt-out survive reopening Settings, disabling one event leaves the others intact and reopening a terminal does not replay previous alerts. Check taskbar attention on a desktop build.

## Related documentation

- [Launch an agent](../workflows/agent-start.md)
- [Confirming a stop or interrupt](../workflows/process-confirmation.md)

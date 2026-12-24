---
schema_version: 1
id: "feature.agent-notifications"
title: "Agent completion and input alerts"
kind: "feature"
status: "verified"
summary: "Choose which chat and terminal events should get your attention."
tags: ["notifications", "agent", "settings", "terminal"]
source_paths: ["crates/ide-agent/src/acp/mod.rs", "crates/ide-agent/src/acp/tests.rs", "crates/ide-agent/src/lib.rs", "crates/ide-agent/src/model.rs", "crates/ide-agent/src/tests.rs", "ui/ide/bindings.ts", "ui/ide/features/agents/__tests__/agentNotifications.test.ts", "ui/ide/features/agents/store.ts", "ui/ide/features/settings/pages/AgentNotificationSettings.tsx", "ui/ide/features/settings/pages/Behavior.module.css", "ui/ide/features/settings/pages/__tests__/AgentNotificationSettings.test.tsx", "ui/ide/features/settings/model/behaviorSchema.ts", "ui/ide/features/settings/pages/behavior.tsx", "ui/ide/workbench/agentNotifications.ts", "ui/ide/workbench/notificationStore.ts", "ui/ide/workbench/osNotifications.ts", "ui/ide/workbench/__tests__/osNotifications.test.ts", "ui/terminal/__tests__/agentAlerts.test.ts", "ui/terminal/agentAlerts.ts", "ui/utils/terminalStream.ts", "ui/ide/features/agents/noticeSubject.ts", "ui/ide/workbench/Notifications.tsx", "ui/ide/workbench/__tests__/notificationStripeMenu.test.tsx", "ui/ide/workbench/toolwindows/ToolWindows.tsx", "crates/ide-core/src/settings.rs", "ui/ide/workbench/unreadBadge.ts", "ui/ide/workbench/__tests__/unreadBadge.test.ts", "crates/ide-app/src/commands/system_notify.rs", "ui/ide/features/settings/pages/SystemNotificationsRow.tsx", "ui/ide/features/settings/pages/__tests__/SystemNotificationsRow.test.tsx", "ui/ide/workbench/chime.ts", "ui/ide/workbench/__tests__/chime.test.ts"]
related_specs: ["workflow.agent-start", "workflow.process-confirmation", "feature.web-access"]
last_doc_update_at: "2026-12-24T13:58:36Z"
last_verified_at: "2026-12-24T13:58:36Z"
last_verified_code_commit: "91d27d1"
last_source_change_commit: "91d27d1b1a74518bbb02a1a1c58fcc5a3036a606"
last_source_change_at: "2026-12-24T20:58:18+07:00"
source_fingerprint: "sha256:adcb8ba219ed8e423641cf38362a12d750008e0d13e9627a151c980d90e97885"
---

# Agent completion and input alerts

## Choose when to be notified

Go to **Settings > Appearance & Behavior > Notifications > AI agents**. The two rows are independent for each column. For example, for terminal alerts about decisions only, check **AI terminal > Needs your input** and leave **Agent finished** off. Changing this does not affect the chat wrapper.

- **Chat wrapper** inherits **External Tools** preferences until you change a specific event.
- **AI terminal** alerts are on until you turn an event off. An unset event follows the External Tools group, so turning that group off also silences it.
- Global balloon and sound preferences still apply; sound is on by default. An enabled event can request taskbar attention while OmniTerm is in the background.
- **Notice text:** the title is `{agent} {profile} - {folder name}`. The profile appears only for a Claude profile other than the default one. The folder name is the last part of the working folder, never the full path; a worktree uses its project's folder name. The home folder reads **Home**. The body is a fixed sentence: "Your agent is ready." or "Your agent needs your input." Command output, transcripts and task titles never appear in a notice. Chat and AI terminal notices, in-app and in the system, use the same text. On the desktop app, turning on **Use system notifications instead of in-app balloons** (`notifications.os`, off by default) routes would-be balloons to the operating system while still playing the app's chime once. Any non-`info` notification whose key starts with `agent:` or group starts with `agent-` is sent to the OS with fixed generic text ("AI agent stopped with an error" / "Chat wrapper") instead of its task title or error message. Windows shows notifications only for an app with a Start menu shortcut. In a portable copy the setting is therefore off and locked, with a note to install OmniTerm, and notices stay in the app. A toast the system drops for another reason, such as Do Not Disturb, is not reported. Clicking a toast does nothing.
- The app icon carries the unread count from the **Notifications** list, up to `9+`, whichever way notices are delivered. Windows marks each window's taskbar button with that window's own count. macOS and Linux show one total for all windows, where the desktop supports it. Opening the list clears it.
- Right-click the **Notifications** button in the tool-window strip and choose **Clear All Notifications** to empty the list and the balloons. The badge follows. The web view has no tool-window strip, so it has no such menu.
- In a browser, the sound of a finished agent has its own switch in the Sessions toolbar and ignores the settings here. See [Web Access](web-access.md#what-a-browser-can-do). The other notices keep the global sound setting.

## What triggers a notice

The chat wrapper uses structured task changes for input and a confirmed end of the final turn for completion. Completion waits for the work the agent still reports: sub-agents that have not ended and background commands that are not ambient. The finished notice follows only when none is left, after a 3-second grace, and the chat is still ready. Reopening a ready conversation, canceling a turn or seeing a paused task does not mean the work finished. A task already in view does not need a duplicate popup.

An AI terminal has no universal completion event. For a connected local agent, OmniTerm inspects a short section of the rendered terminal after live writes. A recognized approval prompt can signal input. Completion requires a transition from a working indicator to a recognized ready prompt. Claude Code's status line counts of background shells, monitors, agents or tasks, and its "waiting for background work" line, count as working, so no finished notice comes until they end. A different CLI layout can lead to missed alerts. A quiet process, ordinary shell, SSH connection or replayed output is not a completion signal.

## Code map

- `ui/ide/features/settings/pages/AgentNotificationSettings.tsx`: writes the four choices to `notifications.groups`.
- `ui/ide/workbench/agentNotifications.ts`: applies event and surface preferences, builds the notice title and home-folder name, and requests background attention.
- `ui/ide/features/agents/noticeSubject.ts`: picks the agent, Claude profile and working folder of a chat for its notice.
- `ui/ide/workbench/Notifications.tsx`: the Notifications list and its stripe-button menu, with **Clear All Notifications**. `ToolWindows.tsx` opens that menu on right-click.
- `ui/ide/workbench/chime.ts`: the notification sound.
- `ui/ide/workbench/notificationStore.ts`: plays the sound, unless the notice is `silent`, and shows balloons for a group's effective preference, or delegates to `osNotifications.ts` when `notifications.os` is enabled and the notice is not `userInitiated`.
- `ui/ide/workbench/osNotifications.ts`: gates OS delivery on Tauri and `notifications.os`, replaces non-`info` agent notification text with fixed generic labels, and calls `commands.windowNotifyOs`.
- `ui/ide/features/settings/model/behaviorSchema.ts` and `crates/ide-core/src/settings.rs`: default balloon and sound settings.
- `ui/ide/features/settings/pages/SystemNotificationsRow.tsx`: locks the setting where `window_can_notify_os` finds no registered app.
- `ui/ide/workbench/unreadBadge.ts` and `crates/ide-app/src/commands/system_notify.rs`: count unread notices, draw the badge and send system notifications from Rust.
- `crates/ide-agent/src/lib.rs`, `model.rs` and `ui/ide/features/agents/store.ts`: distinguish a successful turn from a transition to idle, and emit the finished event only after pending sub-agent and background work ends (with the 3-second grace).
- `ui/terminal/agentAlerts.ts` and `ui/utils/terminalStream.ts`: sample the bottom of a live agent screen, not scrollback or restored text.

## Verification

`AgentNotificationSettings.test.tsx`, `agentNotifications.test.ts`, `agentAlerts.test.ts` and `osNotifications.test.ts` cover preferences, wrapper events, terminal transitions and OS notification routing. `agentNotifications.test.ts` also covers the title format, the home-folder name on Windows, macOS and Linux, and other folders keeping their names. `notificationStripeMenu.test.tsx` covers Clear All Notifications. `SystemNotificationsRow.test.tsx` covers the locked setting. `unreadBadge.test.ts` and the Rust tests in `system_notify.rs` cover the unread count and the badge. See a real notification and badge on an installed build. Test completion, prompts and cancellation separately. Check that the defaults and any opt-out survive reopening Settings, disabling one event leaves the others intact and reopening a terminal does not replay previous alerts. Check taskbar attention on a desktop build.

## Related documentation

- [Launch an agent](../workflows/agent-start.md)
- [Confirming a stop or interrupt](../workflows/process-confirmation.md)
- [Web Access](web-access.md)

---
schema_version: 1
id: "feature.session-usage"
title: "Context budget, quota readings and suspension"
kind: "feature"
status: "verified"
summary: "Find effective Claude context, 5H and 7D indicators, compaction and dispatch holds in native events and the wrapper."
tags: ["context", "quota", "suspend", "compact"]
source_paths: ["crates/app-core/src/agent_quota/agy_bridge.rs", "crates/app-core/src/agent_quota/agy_bridge_install.rs", "crates/app-core/src/agent_quota/agy_bridge_install_tests.rs", "crates/app-core/src/agent_quota/agy_bridge_tests.rs", "crates/app-core/src/agent_quota/claude_bridge_run.rs", "crates/app-core/src/agent_quota/claude_bridge_run_tests.rs", "crates/app-core/src/agent_quota/iso_time.rs", "crates/app-core/src/agent_quota/mod.rs", "crates/app-core/src/agent_quota/statusline_store_tests.rs", "crates/app-core/src/claude_settings.rs", "crates/ide-agent/src/chat_profiles.rs", "crates/ide-agent/src/config.rs", "crates/ide-agent/src/external.rs", "crates/ide-agent/src/import_tests.rs", "crates/ide-agent/src/lib.rs", "crates/ide-agent/src/mcp/global/tests.rs", "crates/ide-agent/src/model.rs", "crates/ide-agent/src/native/claude/cli.rs", "crates/ide-agent/src/native/claude/context.rs", "crates/ide-agent/src/native/claude/mod.rs", "crates/ide-agent/src/native/claude/tests.rs", "crates/ide-agent/src/native/claude/translate.rs", "crates/ide-agent/src/native/codex/mod.rs", "crates/ide-agent/src/native/codex/tests.rs", "crates/ide-agent/src/native/codex/translate.rs", "crates/ide-agent/src/tests.rs", "crates/ide-core/src/process.rs", "crates/ide-core/src/process/session.rs", "crates/ide-core/src/process/session_windows.rs", "crates/ide-jsonrpc/src/lib.rs", "crates/ide-jsonrpc/src/session.rs", "ui/ide/bindings.ts", "ui/ide/features/agents/Composer.module.css", "ui/ide/features/agents/Composer.tsx", "ui/ide/features/agents/ContextMeter.module.css", "ui/ide/features/agents/ContextMeter.tsx", "ui/ide/features/agents/DraftQuota.tsx", "ui/ide/features/agents/QuotaMeter.module.css", "ui/ide/features/agents/QuotaMeter.tsx", "ui/ide/features/agents/SessionMeters.tsx", "ui/ide/features/agents/useComposerGeometry.ts", "ui/ide/features/agents/useNow.ts", "ui/ide/features/agents/__tests__/composerGeometry.test.tsx", "ui/ide/features/agents/__tests__/quotaMeter.test.tsx", "ui/ide/features/agents/__tests__/sessionMeters.test.tsx", "crates/ide-agent/src/native/codex/account.rs", "ui/ide/features/agents/HomeEditor.tsx", "ui/ide/features/agents/Session.module.css", "ui/ide/features/agents/SessionEditor.tsx", "ui/ide/features/agents/__tests__/contextMeter.test.tsx", "ui/ide/features/agents/__tests__/draftQuota.test.tsx", "ui/ide/features/agents/__tests__/sessionControls.test.tsx", "ui/ide/features/agents/__tests__/wrapperStop.test.ts", "ui/ide/features/agents/__tests__/wrapperUsage.test.ts", "ui/ide/features/agents/composerModel.ts", "ui/ide/features/agents/model.ts", "ui/ide/features/agents/profileIdentity.ts", "ui/ide/features/agents/quotaWindows.ts", "ui/ide/features/agents/store.ts", "ui/ide/features/agents/wrapperUsage.ts", "ui/ide/features/settings/pages/tools.tsx", "ui/ide/ui/Tooltip.tsx"]
related_specs: ["workflow.agent-start", "workflow.process-confirmation"]
last_doc_update_at: "2026-12-24T11:52:01Z"
last_verified_at: "2026-12-24T13:58:36Z"
last_verified_code_commit: "91d27d1"
last_source_change_commit: "91d27d1b1a74518bbb02a1a1c58fcc5a3036a606"
last_source_change_at: "2026-12-24T20:58:18+07:00"
source_fingerprint: "sha256:dbdd4d3a6472806557d5cefc5da75347cd6563a3ced5068d1bf87d319ae70953"
---

# Context budget, quota readings and suspension

## Purpose and boundaries

Explain how much of the active conversation and plan is used without inventing unavailable readings. Context tokens and account allowance measure different things.

## Observable behavior

- **Context:** open the context indicator to compare usage with the effective budget. A 400K auto-compact window can govern a 1M model. The model ceiling and a separately reported compaction trigger are not the same number. Use the session's launch settings, effective model settings and matching native report; do not apply one fixed cap to all models. Disabled auto-compaction uses the model ceiling.
- **Details:** compare the effective window against model capacity. When the agent reports a valid trigger, **Until auto-compact** shows remaining tokens before that trigger, not all free space. **Free space** subtracts used tokens and the reported buffer, never deferred tools. An overfull window shows the overage and zero free space.
- **Breakdown:** compare each category as a share of both used tokens and the window. Expand reported groups for individual items. Cache and reasoning counts already included in input or output do not add to the total. Reuse appears only when consistent input counters are available. Transcript counts cover earlier turns too; messages, attachments, tool calls and subagents are counts, not token estimates.
- **Compaction:** Above 75% used, warn in orange. Offer **Compact** only above 80% when the agent supports a built-in `/compact` or `/compress`. Do not run a similarly named skill or compact merely because the threshold was crossed.
- **Chat box figures:** cost and work time (the settings **Session cost** and **Time spent on the task**) sit at the top right inside the box, and do not take clicks. They hide while painted text or an attachment reaches them, and return when it no longer does. An empty box leaves room for its placeholder; if that would take more than half the width, the figures hide instead.
- **Quota:** with **Show usage limits** enabled, supported Claude and Codex drafts and active chats show one 16 px donut in the chat box's bottom row: its upper arc is the 5H window and its lower arc the 7D window, with `5h%/7d%` beside it. Hovering or focusing it shows a tooltip. Clicking it opens every reported window with its used percentage and reset time, plus credits and reset counts when reported. Active chats use the reporting task's readings. Percentages mean used; warnings use remaining allowance (below 20% orange, below 10% red). A dash or **Unavailable** means unavailable, not zero. Never relabel an unrelated provider period, and show other periods under their own names.
- **Context popup:** the context indicator's popup also lists the session's quota (every window, with reset time) and the estimated cost when the agent reports one. It shows these whatever **Session cost** and **Show usage limits** say; those settings only control the chat box.
- **Late windows:** a window or browser that connects after a limit report gets the session's last reading, live only and not saved to disk.
- **Manual suspension:** confirm **Suspend** in a busy chat to pause that task’s local agent and its owned processes. Use **Resume** to continue the existing turn. Work the agent started on its own (outside a turn OmniTerm started) counts as live work alongside turns and background tasks. This is not a cancel-and-restart operation. A task with no live work can hold dispatch without a running process. See [process boundaries and recovery](../workflows/process-confirmation.md).
- **Quota hold:** Exhaustion can block future dispatch without stopping an in-progress turn. Respect a known reset or wait for a fresh reading of a window with unknown reset. A rejection with no current window requires explicit retry. Do not automatically resend rejected prompts. An exhaustion report during manual suspension keeps queued work on hold after the local processes resume. When resuming from a non-quota hold clears a **Limited** status, the task shows **Running** if the agent is working on its own and **Ready** otherwise.

## Interfaces and data

Usage events belong to a task. Before the first message, a draft uses only a recent matching wrapper report from the verified provider and configuration binding. Readings older than ten minutes, elapsed windows and unavailable readings stay dashes, not zero. The draft does not read legacy terminal status-line caches, start a quota probe, or send a prompt. Do not fill a missing period with another profile's report. Claude and Antigravity terminal bridges preserve previous status-line output and do not inject their own quota text. Transcripts of `/usage` probes run by quota tools are hidden from session history.

On a supported native Claude session (version 2.1.312 or newer), a successful turn with usage can request `get_context_usage` in summary mode after streaming ends. This does not automatically request a full count. Missing plan windows can trigger `get_usage` with `skip_behaviors: true` after a successful turn, even one without token counters, at most once a minute per process. This is not an idle polling loop or a typed slash command. Older or unknown versions rely on available reports.

Codex credits and usage-reset counts come from `account/rateLimits/read`. OmniTerm sends it in the background after a session starts, loads or forks and after each limit update, at most once a minute, with a 20-second wait. It never blocks a turn and stops for good only when the CLI does not know the method. The popup shows **Usage resets left** only when a count was reported. Claude reports no reset count here, and its credits are not shown.

## Code map

- `crates/ide-agent/src/native/claude/context.rs`: resolves the active budget and schedules guarded post-turn requests.
- `crates/ide-agent/src/native/claude/translate.rs`: decodes Claude reports and usage windows.
- `ui/ide/features/agents/ContextMeter.tsx`: renders the budget and optional breakdown.
- `ui/ide/features/agents/DraftQuota.tsx`: selects the matching draft reading.
- `ui/ide/features/agents/SessionMeters.tsx`: the chat box's quota and context meters, and its cost and work-time figures.
- `ui/ide/features/agents/QuotaMeter.tsx`: the 5H/7D donut and its popup of every window, credits and resets.
- `ui/ide/features/agents/useComposerGeometry.ts`: measures the painted text to hide the top-right figures when text reaches them.
- `crates/ide-agent/src/native/codex/account.rs`: reads Codex credits and reset counts in the background.
- `ui/ide/features/agents/SessionEditor.tsx`: renders the header action and passes the meters to the composer.
- `ui/ide/features/agents/store.ts`: tracks task-owned reports, holds and queued turns.

## Verification

`contextMeter.test.tsx` checks the 400K budget, overage, partial reports, overlapping categories, cache reuse and transcript privacy. `wrapperUsage.test.ts`, `draftQuota.test.tsx` and `sessionControls.test.tsx` check thresholds, matching, missing data and actions. `quotaMeter.test.tsx`, `sessionMeters.test.tsx` and `composerGeometry.test.tsx` cover the donut, the popup, the hidden figures and the textarea height after a resize. Native Claude replay tests exercise a successful turn without token counters. Actual account resets and provider responses require a signed-in session.

## Related documentation

- [Launch an agent, select a profile and reopen work](../workflows/agent-start.md)
- [Confirming a stop or interrupt](../workflows/process-confirmation.md)

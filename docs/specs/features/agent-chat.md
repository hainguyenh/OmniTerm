---
schema_version: 1
id: "feature.agent-chat"
title: "Queued messages, argument hints, rename and rewind in chats"
kind: "feature"
status: "partial"
summary: "Reorder or merge waiting messages, fill skill argument hints, rename a chat, search the rewind list and open run details."
tags: ["agents", "chat", "queue", "rewind", "rename", "hint"]
source_paths: ["crates/ide-agent/src/lib.rs", "crates/ide-agent/src/model.rs", "crates/ide-agent/src/queue.rs", "crates/ide-agent/src/skills.rs", "crates/ide-host/src/ops/agent.rs", "crates/ide-host/src/trust.rs", "crates/web-access/examples/demo/chat.rs", "crates/web-access/examples/demo/host.rs", "tests/perf/animation-cases.mjs", "tests/perf/animations.mjs", "tests/perf/app.mjs", "tests/perf/chat-idle.mjs", "tests/perf/chat-stream.mjs", "tests/perf/looks.mjs", "tests/perf/measure.mjs", "tests/perf/scene.mjs", "ui/features/agent-quota/agentQuota.css", "ui/features/agent-quota/headerBusyArt.css", "ui/features/agent-quota/zoneAnimations.css", "ui/ide/editor/core/view/EditorZoom.tsx", "ui/ide/editor/core/view/__tests__/editorZoomWatch.test.tsx", "ui/ide/features/agents/ActivityDot.tsx", "ui/ide/features/agents/Composer.tsx", "ui/ide/features/agents/QueuedMessages.tsx", "ui/ide/features/agents/RewindList.tsx", "ui/ide/features/agents/RunDetails.tsx", "ui/ide/features/agents/SessionEditor.tsx", "ui/ide/features/agents/__tests__/argumentHint.test.tsx", "ui/ide/features/agents/__tests__/headerRename.test.tsx", "ui/ide/features/agents/__tests__/queuedMessages.test.tsx", "ui/ide/features/agents/__tests__/rewindList.test.tsx", "ui/ide/features/agents/__tests__/rewindMenu.test.tsx", "ui/ide/features/agents/__tests__/runOutput.test.tsx", "ui/ide/features/agents/__tests__/streamedReplies.test.tsx", "ui/ide/features/agents/composerModel.ts", "ui/ide/features/agents/model.ts", "ui/ide/features/agents/rewindPoints.ts"]
related_specs: ["workflow.agent-start", "feature.session-usage", "feature.freeze-report"]
last_doc_update_at: "2026-12-25T17:45:19Z"
last_verified_at: "2026-12-25T18:01:30Z"
last_verified_code_commit: "b724c77"
last_source_change_commit: "b724c77a6eb8e814834c50fff567665db2461945"
last_source_change_at: "2026-12-26T00:33:06+07:00"
source_fingerprint: "sha256:fbec76ba60d26a8240c50b4a9923a0fbf958d5fb5e8bbf24f4df0bfa223f4b23"
---

# Queued messages, argument hints, rename and rewind in chats

## Purpose and boundaries

Lets the user change what waits in a chat before the agent reads it, name a chat, find an earlier message to go back to, and open a background run. Out of scope: how a turn starts (see the agent-start workflow) and the context and quota figures (see session usage).

## Observable behavior

- **Reorder.** With two or more waiting messages, drag a row with a mouse, pen or finger, from anywhere except its buttons. Each row also has a handle: drag it, or focus it and press ↑ or ↓; focus follows the message. A message whose delivery is unconfirmed cannot be dragged. A tap on the handle opens **Move up** and **Move down**.
- **Merge.** **Merge into previous** appears from the second message. The texts join on a new line (no break if one is empty), files appear once, and all images follow.
- **Refused.** A move or merge is refused while a message is being sent, and for a message whose delivery is unconfirmed, since it may already have arrived. A merge needs its target to be the message right before it. In a project that is not trusted, move and merge are refused; remove still works.
- **Argument hint.** When the message ends with a whole command name that has a hint, and the completion list is closed, the hint shows as ghost text. It is never part of the draft or the sent text. **Tab** fills it in, selected, so typing replaces it. **Escape** hides it for that text. An agent's suggested message takes the ghost text first. Phone and touch browsers have no Tab, so they show a **Fill hint** button.
- **Header.** The provider's logo names the agent. After the chat's own name, an icon shows whether it works in the local checkout or a worktree; both icons have a tooltip. Then come the Claude profile, if any, the project and the branch. Only the activity dot says Running, Ready or Starting. Words appear only for Resume needed, Suspended, Failed, Archived and a usage limit with its reset time.
- **Rename.** A pencil button sits in the header. A user's name shows after the provider's logo and also becomes the tab and list title. Later titles from the agent do not replace it. An empty name restores the original title. A chat renamed by an older version has no saved original, so restore uses its first message. Restoring a chat that was never renamed does nothing.
- **Rewind list.** Messages, newest first, with send time when known, wrapped text and, for turns with finished edits, +added and −deleted lines. Search needs every typed word in the message text or attachment names. Arrows, Enter, click and tap pick a message.
- **Line counts** come only from finished edit-tool diffs. They are left out when there are none, for turns with a sub-agent, and for files changed by shell commands.
- **Run details.** The background button opens a dialog with the run's name, whether it still runs, elapsed time, command and output, each with a copy button.
- **Streamed replies.** Entry changes are batched for 40 ms (`FLUSH_DELAY`) before they are sent. When a new piece of streamed text arrives, only the reply being written renders again. Earlier replies keep the same time and turn objects until their turn changes (when it finishes, or when a message is steered into it). The editor zoom control beside it checks only the parts a change adds, not the whole pane.
- **Busy animations.** The travelling header art, the lightning and fire usage lines and the endless progress bar move with CSS transforms, so they lay out and repaint nothing. The reduced-motion setting stops the usage lines and the art.

## Code map

- `crates/ide-agent/src/queue.rs`: move, merge and their refusals.
- `crates/ide-agent/src/lib.rs`: rename, the original title and the steering lock.
- `crates/ide-agent/src/model.rs`: `originalTitle` on a task.
- `crates/ide-agent/src/skills.rs`: keeps a hint on disk when the agent omits it.
- `crates/ide-host/src/ops/agent.rs` and `trust.rs`: move and merge commands and the untrusted-project list.
- `ui/ide/features/agents/QueuedMessages.tsx`: queue rows, dragging, handle and merge.
- `ui/ide/features/agents/Composer.tsx` and `composerModel.ts`: hint ghost text, Tab and Fill hint.
- `ui/ide/features/agents/SessionEditor.tsx` and `ActivityDot.tsx`: header, rename and the memoized `Entry` row using `replyTurns` and `replyTimes`.
- `ui/ide/features/agents/model.ts`: `keptTimes` and `keptTurns` `WeakMap` caches used by `replyTimes` and `replyTurns`.
- `ui/ide/features/agents/RewindList.tsx` and `rewindPoints.ts`: rewind search and line counts.
- `ui/ide/features/agents/RunDetails.tsx`: run dialog.
- `ui/ide/editor/core/view/EditorZoom.tsx`: `bringsZoomable` decides whether a change can add something to zoom.
- `ui/features/agent-quota/headerBusyArt.css`, `zoneAnimations.css` and `mutedPalette.css` (the last two imported by `agentQuota.css`): header art, usage line animations and the muted quota colors.
- `tests/perf/chat-stream.mjs`, `tests/perf/scene.mjs` and `tests/perf/app.mjs`: browser speed test, made-up long conversation and chunks, and build-serving helpers.
- `crates/web-access/examples/demo/chat.rs` and `host.rs`: `append` scene for streaming onto the last reply, and `DEMO_OUTPUT_MS` for steady terminal output during the speed test.

## Verification

Rust: `cargo test -p ide-agent`. Vitest: `queuedMessages`, `argumentHint`, `headerRename`, `rewindList`, `rewindMenu`, `runOutput` and `streamedReplies` tests under `ui/ide/features/agents/__tests__/`, `editorZoomWatch` for the zoom control and `quotaStyles` for the animations. A browser check with demo data at 390, 820 and 1440 px passed for these screens. Not verified: real drag on a phone, the desktop app, and live Claude or Codex sessions.

Speed test (not part of the normal test run; uses made-up data and runs in a browser against the Web Access demo server, not in the desktop app):

`node tests/perf/chat-stream.mjs [--runs N] [--updates N] [--dist label=folder]... [--profile file.cpuprofile] [--shot file.png]`

Needs a Chromium browser (`OMNITERM_WEB_BROWSER`), the demo server (`cargo build -p omniterm-web-access --example demo`) and `pnpm build:frontend`. Defaults: `--runs 1`, `--updates 300`, and `dist/` when `--dist` is omitted. With more than one `--dist`, runs alternate between the builds. It opens a made-up 100-turn conversation beside a terminal printing every 40 ms (`DEMO_OUTPUT_MS=40`) and streams chunks every 40 ms. No measured results are recorded here.

Three more scripts take the same browser: `chat-idle.mjs` measures a working chat with no new text and what each animation costs, `animations.mjs` compares single animations between checkouts (`--css label=folder`), and `looks.mjs --before <checkout>` compares their pictures.

## Related documentation

- [Launch an agent, select a profile and reopen work](../workflows/agent-start.md)
- [Context budget, quota readings and suspension](session-usage.md)
- [Freeze report](freeze-report.md)

## Known limitations and open questions

- On a 390 px screen, a long profile name cuts the header and a queued message shows about ten characters beside three buttons. Touch users can read the rest only by choosing Edit.

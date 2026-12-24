---
schema_version: 1
id: "feature.agent-chat"
title: "Queued messages, argument hints, rename and rewind in chats"
kind: "feature"
status: "partial"
summary: "Reorder or merge waiting messages, fill skill argument hints, rename a chat, search the rewind list and open run details."
tags: ["agents", "chat", "queue", "rewind", "rename", "hint"]
source_paths: ["crates/ide-agent/src/lib.rs", "crates/ide-agent/src/model.rs", "crates/ide-agent/src/queue.rs", "crates/ide-agent/src/skills.rs", "crates/ide-host/src/ops/agent.rs", "crates/ide-host/src/trust.rs", "ui/ide/features/agents/ActivityDot.tsx", "ui/ide/features/agents/Composer.tsx", "ui/ide/features/agents/QueuedMessages.tsx", "ui/ide/features/agents/RewindList.tsx", "ui/ide/features/agents/RunDetails.tsx", "ui/ide/features/agents/SessionEditor.tsx", "ui/ide/features/agents/composerModel.ts", "ui/ide/features/agents/rewindPoints.ts", "ui/ide/features/agents/__tests__/argumentHint.test.tsx", "ui/ide/features/agents/__tests__/headerRename.test.tsx", "ui/ide/features/agents/__tests__/queuedMessages.test.tsx", "ui/ide/features/agents/__tests__/rewindList.test.tsx", "ui/ide/features/agents/__tests__/rewindMenu.test.tsx", "ui/ide/features/agents/__tests__/runOutput.test.tsx"]
related_specs: ["workflow.agent-start", "feature.session-usage"]
last_doc_update_at: "2026-12-24T11:52:01Z"
last_verified_at: "2026-12-24T11:52:01Z"
last_verified_code_commit: "c2cf028"
last_source_change_commit: "dabd51d232cd0f7a12ee9f0503416c791c9381f3"
last_source_change_at: "2026-12-24T18:42:21+07:00"
source_fingerprint: "sha256:3fc3970c22ef5b895b3f3c9ccf1919db3e80606c6a54a090d6c7ba231e65d5d6"
---

# Queued messages, argument hints, rename and rewind in chats

## Purpose and boundaries

Lets the user change what waits in a chat before the agent reads it, name a chat, find an earlier message to go back to, and open a background run. Out of scope: how a turn starts (see the agent-start workflow) and the context and quota figures (see session usage).

## Observable behavior

- **Reorder.** With two or more waiting messages, each row has a handle. Drag it with a mouse, pen or finger, or focus it and press ↑ or ↓; focus follows the message. A tap on the handle opens **Move up** and **Move down**.
- **Merge.** **Merge into previous** appears from the second message. The texts join on a new line (no break if one is empty), files appear once, and all images follow.
- **Refused.** A move or merge is refused while a message is being sent, and for a message whose delivery is unconfirmed, since it may already have arrived. A merge needs its target to be the message right before it. In a project that is not trusted, move and merge are refused; remove still works.
- **Argument hint.** When the message ends with a whole command name that has a hint, and the completion list is closed, the hint shows as ghost text. It is never part of the draft or the sent text. **Tab** fills it in, selected, so typing replaces it. **Escape** hides it for that text. An agent's suggested message takes the ghost text first. Phone and touch browsers have no Tab, so they show a **Fill hint** button.
- **Header.** The provider name, and for a Claude chat with a profile, the profile in brackets. Only the activity dot says Running, Ready or Starting. Words appear only for Resume needed, Suspended, Failed, Archived and a usage limit with its reset time.
- **Rename.** A pencil button sits in the header. A user's name shows before the provider name and also becomes the tab and list title. Later titles from the agent do not replace it. An empty name restores the original title. A chat renamed by an older version has no saved original, so restore uses its first message. Restoring a chat that was never renamed does nothing.
- **Rewind list.** Messages, newest first, with send time when known, wrapped text and, for turns with finished edits, +added and −deleted lines. Search needs every typed word in the message text or attachment names. Arrows, Enter, click and tap pick a message.
- **Line counts** come only from finished edit-tool diffs. They are left out when there are none, for turns with a sub-agent, and for files changed by shell commands.
- **Run details.** The background button opens a dialog with the run's name, whether it still runs, elapsed time, command and output, each with a copy button.

## Code map

- `crates/ide-agent/src/queue.rs`: move, merge and their refusals.
- `crates/ide-agent/src/lib.rs`: rename, the original title and the steering lock.
- `crates/ide-agent/src/model.rs`: `originalTitle` on a task.
- `crates/ide-agent/src/skills.rs`: keeps a hint on disk when the agent omits it.
- `crates/ide-host/src/ops/agent.rs` and `trust.rs`: move and merge commands and the untrusted-project list.
- `ui/ide/features/agents/QueuedMessages.tsx`: queue rows, handle and merge.
- `ui/ide/features/agents/Composer.tsx` and `composerModel.ts`: hint ghost text, Tab and Fill hint.
- `ui/ide/features/agents/SessionEditor.tsx` and `ActivityDot.tsx`: header and rename.
- `ui/ide/features/agents/RewindList.tsx` and `rewindPoints.ts`: rewind search and line counts.
- `ui/ide/features/agents/RunDetails.tsx`: run dialog.

## Verification

Rust: `cargo test -p ide-agent`. Vitest: `queuedMessages`, `argumentHint`, `headerRename`, `rewindList`, `rewindMenu` and `runOutput` tests under `ui/ide/features/agents/__tests__/`. A browser check with demo data at 390, 820 and 1440 px passed for these screens. Not verified: real drag on a phone, the desktop app, and live Claude or Codex sessions.

## Related documentation

- [Launch an agent, select a profile and reopen work](../workflows/agent-start.md)
- [Context budget, quota readings and suspension](session-usage.md)

## Known limitations and open questions

- On a 390 px screen, a long profile name cuts the header and a queued message shows about ten characters beside three buttons. Touch users can read the rest only by choosing Edit.

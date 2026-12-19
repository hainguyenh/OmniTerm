---
schema_version: 1
id: "workflow.chat-paths"
title: "Chat attachments and path links"
kind: "workflow"
status: "verified"
summary: "Select project references with @ and navigate a chat reply without opening arbitrary paths."
tags: ["chat", "attachments", "files", "explorer", "worktree"]
source_paths: ["crates/ide-agent/src/lib.rs", "crates/ide-app/src/commands/fs.rs", "crates/ide-app/src/commands/mod.rs", "crates/ide-app/src/commands/nav.rs", "crates/ide-host/src/ops/agent.rs", "crates/ide-host/src/ops/fs.rs", "crates/ide-host/src/ops/fs/agent_path.rs", "crates/ide-host/src/ops/nav.rs", "crates/ide-host/src/rpc.rs", "crates/ide-host/tests/trust.rs", "crates/ide-plugin/src/lib.rs", "crates/ide-plugin/src/sandbox.rs", "crates/ide-search/src/ignored.rs", "crates/ide-search/src/lib.rs", "crates/ide-search/src/mask.rs", "crates/ide-search/src/references.rs", "ui/ide/bindings.ts", "ui/ide/features/agents/Composer.module.css", "ui/ide/features/agents/Composer.tsx", "ui/ide/features/agents/HomeEditor.tsx", "ui/ide/features/agents/Markdown.tsx", "ui/ide/features/agents/Session.module.css", "ui/ide/features/agents/SessionEditor.tsx", "ui/ide/features/agents/TranscriptNavigation.tsx", "ui/ide/features/agents/__tests__/composerReferences.test.tsx", "ui/ide/features/agents/__tests__/transcriptNavigation.test.tsx", "ui/ide/features/agents/__tests__/transcriptPaths.test.ts", "ui/ide/features/agents/composerModel.ts", "ui/ide/features/agents/conversation.ts", "ui/ide/features/agents/transcriptPaths.ts", "ui/ide/features/agents/useFileReferences.ts"]
related_specs: ["workflow.agent-start", "feature.indexing"]
last_doc_update_at: "2026-12-20T00:00:00Z"
last_verified_at: "2026-12-20T00:00:00Z"
last_verified_code_commit: "2239953"
last_source_change_commit: "223995326391f93a0cba1768ba8b98c0609ffab9"
last_source_change_at: "2026-12-17T12:16:50+07:00"
source_fingerprint: "sha256:74f2ea0abf469cce8ba585b05017e8b84023fc04fb317e682208fa6259e5a8b1"
---

# Chat attachments and path links

## Choose a file or folder

In **New Task** or a session prompt, type `@` after whitespace or at the start. For example, enter `@src/` to browse a folder or start with `@"test data/` for a path with spaces. Use the arrow keys to change the selection. **Tab** on a folder continues inside it; **Enter** or a click attaches the item. **Esc** dismisses the list. A name still being typed is editable text, not a completed attachment.

The picker searches the selected checkout, not a same-named file in a sibling project. The trusted host checks each query without serving cached index hits, starting the index or reading matching files. The search respects project exclusions and ignore files, skips links and returns up to 50 matches. It stops cooperatively after 50,000 names or 380 ms; an individual filesystem operation can take longer. A shortened list is not evidence that a file is missing; narrow the folder or query. Changing the query discards stale results.

## Follow a path in a reply

- A recognized relative path resolves against the active task’s working folder, including an isolated worktree, and may climb out of it with `..` but never above the drive or root. An absolute path may name any local file. A path in the other platform’s style, a UNC share, a device name or an NTFS stream is not a link. Use inline code for paths containing spaces. Web links remain web links; fenced code is not treated as navigation.
- The host opens any local file or folder OmniTerm can read, inside or outside the open workspace. A missing or unreadable target shows "Check that the file or folder exists and that OmniTerm can read it."
- Activating a file opens a regular editor tab or the corresponding viewer. Supported line and column suffixes position the editor. Activating a folder reveals it in the project tree. The worktree entry, when needed, is temporary.
- A placeholder such as `short/<slug>/out/` does not identify a unique output. Only its literal parent can be offered as **Reveal parent folder**. OmniTerm does not guess a child folder.
- Rendering a candidate does not inspect its target. On activation the trusted host checks that the task exists and still runs in that folder, applies `..` lexically, refuses links that would reach a network share (Windows symlinks and junctions are followed only while they stay on a local drive), and returns the canonical path. Special files never open. Changing the task or project invalidates a pending result.

## Code map

- `ui/ide/features/agents/Composer.tsx`, `composerModel.ts` and `useFileReferences.ts`: parse and replace the active mention, route key events and ignore obsolete results.
- `crates/ide-agent/src/lib.rs`: `reference_project` confirms the task and its folder. `crates/ide-host/src/ops/fs/agent_path.rs` resolves the local target; `validate_reference_root` now applies only to a draft’s project folder.
- `crates/ide-host/src/ops/nav.rs` and `crates/ide-search/src/references.rs`: scope the request and collect bounded name matches.
- `ui/ide/features/agents/Markdown.tsx`, `transcriptPaths.ts` and `TranscriptNavigation.tsx`: identify candidate links and dispatch explicit clicks and keyboard activations.
- `crates/ide-host/src/ops/fs/agent_path.rs`: check the actual destination before returning a file or folder.

## Verification

`composerReferences.test.tsx` covers selection, folder traversal, quoted names and stale requests. `transcriptNavigation.test.tsx` covers opening files outside the chat’s folder. The Rust reference tests exercise cancellation, masks and ranking. `transcriptPaths.test.ts`, `transcriptNavigation.test.tsx` and the `agent_path.rs` tests cover Windows syntax, paths outside the folder, the root limit, unsafe destinations, template parents and worktree cleanup. Check actual editor focus and Explorer selection in a desktop build.

## Related documentation

- [Launch and select a project](agent-start.md)
- [Project indexing and exclusions](../features/indexing.md)

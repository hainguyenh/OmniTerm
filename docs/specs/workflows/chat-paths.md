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
last_doc_update_at: "2026-12-16T19:22:08+00:00"
last_verified_at: "2026-12-16T19:22:08+00:00"
last_verified_code_commit: "30a8523a0feedd6e44f6ff4c6eeb01b3466bcf71"
last_source_change_commit: "e4fbd6ae4d2c07f109909de0c078e3ea5e5dd287"
last_source_change_at: "2026-12-16T10:25:23Z"
source_fingerprint: "sha256:5e5db8a1dc4417ee995cdba077df728378c0de2a5f180e6c03dbabb9f1f561da"
---

# Chat attachments and path links

## Choose a file or folder

In **New Task** or a session prompt, type `@` after whitespace or at the start. For example, enter `@src/` to browse a folder or start with `@"test data/` for a path with spaces. Use the arrow keys to change the selection. **Tab** on a folder continues inside it; **Enter** or a click attaches the item. **Esc** dismisses the list. A name still being typed is editable text, not a completed attachment.

The picker searches the selected checkout, not a same-named file in a sibling project. The trusted host checks each query without serving cached index hits, starting the index or reading matching files. The search respects project exclusions and ignore files, skips links and returns up to 50 matches. It stops cooperatively after 50,000 names or 380 ms; an individual filesystem operation can take longer. A shortened list is not evidence that a file is missing; narrow the folder or query. Changing the query discards stale results.

## Follow a path in a reply

- A recognized relative path resolves against the active task’s working folder, including an isolated worktree. An absolute path must still be inside that checkout. Use inline code for paths containing spaces. Web links remain web links; fenced code is not treated as navigation.
- Activating a file opens a regular editor tab or the corresponding viewer. Supported line and column suffixes position the editor. Activating a folder reveals it in the project tree. The worktree entry, when needed, is temporary.
- A placeholder such as `short/<slug>/out/` does not identify a unique output. Only its literal parent can be offered as **Reveal parent folder**. OmniTerm does not guess a child folder.
- Rendering a candidate does not inspect its target. On activation the trusted host checks task identity, the original project and canonical containment. A missing or outside path must not open a different file. Changing the task or project invalidates a pending result.

## Code map

- `ui/ide/features/agents/Composer.tsx`, `composerModel.ts` and `useFileReferences.ts`: parse and replace the active mention, route key events and ignore obsolete results.
- `crates/ide-agent/src/lib.rs` and `crates/ide-host/src/ops/agent.rs`: validate the selected task directory and its project membership via `reference_project` and `validate_reference_root`.
- `crates/ide-host/src/ops/nav.rs` and `crates/ide-search/src/references.rs`: scope the request and collect bounded name matches.
- `ui/ide/features/agents/Markdown.tsx`, `transcriptPaths.ts` and `TranscriptNavigation.tsx`: identify candidate links and dispatch explicit clicks and keyboard activations.
- `crates/ide-host/src/ops/fs/agent_path.rs`: check the actual destination before returning a file or folder.

## Verification

`composerReferences.test.tsx` covers selection, folder traversal, quoted names and stale requests. The Rust reference tests exercise cancellation, masks and ranking. `transcriptPaths.test.ts`, `transcriptNavigation.test.tsx` and the native path tests cover Windows syntax, unsafe destinations, template parents and worktree cleanup. Check actual editor focus and Explorer selection in a desktop build.

## Related documentation

- [Launch and select a project](agent-start.md)
- [Project indexing and exclusions](../features/indexing.md)

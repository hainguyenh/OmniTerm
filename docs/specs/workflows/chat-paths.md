---
schema_version: 1
id: "workflow.chat-paths"
title: "Chat attachments and path links"
kind: "workflow"
status: "verified"
summary: "Select project references with @ and navigate a chat reply without opening arbitrary paths."
tags: ["chat", "attachments", "files", "explorer", "worktree"]
source_paths: ["crates/ide-agent/src/lib.rs", "crates/ide-app/src/commands/fs.rs", "crates/ide-app/src/commands/mod.rs", "crates/ide-app/src/commands/nav.rs", "crates/ide-host/src/ops/agent.rs", "crates/ide-host/src/ops/fs.rs", "crates/ide-host/src/ops/fs/agent_path.rs", "crates/ide-host/src/ops/nav.rs", "crates/ide-host/src/rpc.rs", "crates/ide-host/tests/trust.rs", "crates/ide-plugin/src/lib.rs", "crates/ide-plugin/src/sandbox.rs", "crates/ide-search/src/ignored.rs", "crates/ide-search/src/lib.rs", "crates/ide-search/src/mask.rs", "crates/ide-search/src/references.rs", "src-tauri/src/web_access/actions.rs", "ui/ide/bindings.ts", "ui/ide/features/agents/Composer.module.css", "ui/ide/features/agents/Composer.tsx", "ui/ide/features/agents/HomeEditor.tsx", "ui/ide/features/agents/Markdown.tsx", "ui/ide/features/agents/Session.module.css", "ui/ide/features/agents/SessionEditor.tsx", "ui/ide/features/agents/TranscriptNavigation.tsx", "ui/ide/features/agents/__tests__/composerReferences.test.tsx", "ui/ide/features/agents/__tests__/transcriptNavigation.test.tsx", "ui/ide/features/agents/__tests__/transcriptPaths.test.ts", "ui/ide/features/agents/browserFiles.ts", "ui/ide/features/agents/composerModel.ts", "ui/ide/features/agents/conversation.ts", "ui/ide/features/agents/transcriptPaths.ts", "ui/ide/features/agents/useFileReferences.ts"]
related_specs: ["workflow.agent-start", "feature.indexing"]
last_doc_update_at: "2026-12-22T21:28:44Z"
last_verified_at: "2026-12-22T21:28:44Z"
last_verified_code_commit: "1a2194d"
last_source_change_commit: "1a2194d8ff4c2767574484c9f2b07943ad50558f"
last_source_change_at: "2026-12-20T01:49:53+07:00"
source_fingerprint: "sha256:43a5fc83fbf94a5aec3628836ab9f3a3355307cb240c25cf03bee820ed98ab6e"
---

# Chat attachments and path links

## Choose a file or folder

In **New Task** or a session prompt, type `@` after whitespace or at the start. For example, enter `@src/` to browse a folder or start with `@"test data/` for a path with spaces. Use the arrow keys to change the selection. **Tab** on a folder continues inside it; **Enter** or a click attaches the item. **Esc** dismisses the list. A name still being typed is editable text, not a completed attachment.

The picker searches the selected checkout, not a same-named file in a sibling project. The trusted host checks each query without serving cached index hits, starting the index or reading matching files. The search respects project exclusions and ignore files, skips links and returns up to 50 matches. It stops cooperatively after 50,000 names or 380 ms; an individual filesystem operation can take longer. A shortened list is not evidence that a file is missing; narrow the folder or query. Changing the query discards stale results.

## Attach files from the computer

The **@** button starts the same project search. The paperclip, **Attach Files**, opens the system file picker for any file type, inside or outside the project. Images up to 5 MB are sent as images. Other files are added as `@` references: a project file by its relative path, any other file by its full path. An image that cannot be sent as one is also added by its path. In a remote window the agent cannot read this computer's files, so the button becomes **Attach Images** and accepts only images. In a browser session with `web_upload` support, **Attach Files** accepts any file type: PNG, JPEG, GIF and WebP images up to 5 MB are sent as images, while other files and larger or non-sendable images up to 20 MiB are uploaded as base64 to the desktop's attachment folder and attached by their saved path. Clipboard image paste is skipped when `clipboard_image` is unsupported.

## Follow a path in a reply

- A recognized relative path resolves against the active task’s working folder, including an isolated worktree, and may climb out of it with `..` but never above the drive or root. An absolute path may name any local file. A path in the other platform’s style, a UNC share, a device name or an NTFS stream is not a link. Use inline code for paths containing spaces. Web links remain web links; fenced code is not treated as navigation.
- The host opens any local file or folder OmniTerm can read, inside or outside the open workspace. A missing or unreadable target shows "Check that the file or folder exists and that OmniTerm can read it."
- Activating a file opens a regular editor tab or the corresponding viewer. Supported line and column suffixes position the editor. Activating a folder reveals it in the project tree. The worktree entry, when needed, is temporary.
- A placeholder such as `short/<slug>/out/` does not identify a unique output. Only its literal parent can be offered as **Reveal parent folder**. OmniTerm does not guess a child folder.
- Rendering a candidate does not inspect its target. On activation the trusted host checks that the task exists and still runs in that folder, applies `..` lexically, refuses links that would reach a network share (Windows symlinks and junctions are followed only while they stay on a local drive), and returns the canonical path. Special files never open. Changing the task or project invalidates a pending result.

## Code map

- `ui/ide/features/agents/Composer.tsx`, `composerModel.ts` and `useFileReferences.ts`: parse and replace the active mention, route key events and ignore obsolete results.
- `ui/ide/features/agents/browserFiles.ts` and `src-tauri/src/web_access/actions.rs`: upload browser-picked files (up to 20 MiB, base64) to the desktop attachment folder and return the saved path.
- `crates/ide-agent/src/lib.rs`: `reference_project` confirms the task and its folder. `crates/ide-host/src/ops/fs/agent_path.rs` resolves the local target; `validate_reference_root` now applies only to a draft’s project folder.
- `crates/ide-host/src/ops/nav.rs` and `crates/ide-search/src/references.rs`: scope the request and collect bounded name matches.
- `ui/ide/features/agents/Markdown.tsx`, `transcriptPaths.ts` and `TranscriptNavigation.tsx`: identify candidate links and dispatch explicit clicks and keyboard activations.
- `crates/ide-host/src/ops/fs/agent_path.rs`: check the actual destination before returning a file or folder.

## Verification

`composerReferences.test.tsx` covers selection, folder traversal, quoted names, stale requests and attaching files from the picker. `transcriptNavigation.test.tsx` covers opening files outside the chat’s folder. The Rust reference tests exercise cancellation, masks and ranking. `transcriptPaths.test.ts`, `transcriptNavigation.test.tsx` and the `agent_path.rs` tests cover Windows syntax, paths outside the folder, the root limit, unsafe destinations, template parents and worktree cleanup. Check actual editor focus and Explorer selection in a desktop build.

## Related documentation

- [Launch an agent, select a profile and reopen work](agent-start.md)
- [Index exclusions and scan cancellation](../features/indexing.md)

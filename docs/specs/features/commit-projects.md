---
schema_version: 1
id: "feature.commit-projects"
title: "Git projects in the Commit panel"
kind: "feature"
status: "verified"
summary: "Find repository selection, clean rows and commit targeting in the IDE VCS picker."
tags: ["git", "commit", "workspace"]
source_paths: ["ui/ide/features/vcs/CommitProjectPicker.tsx", "ui/ide/features/vcs/CommitView.module.css", "ui/ide/features/vcs/CommitView.tsx", "ui/ide/features/vcs/ProjectRadioList.tsx", "ui/ide/features/vcs/__tests__/changeProjects.test.ts", "ui/ide/features/vcs/__tests__/commitProjectPicker.test.tsx", "ui/ide/features/vcs/changelists.ts", "ui/ide/features/vcs/changes.ts", "ui/ide/features/vcs/commitStore.ts"]
related_specs: ["workflow.agent-start", "feature.indexing"]
last_doc_update_at: "2026-12-20T00:00:00Z"
last_verified_at: "2026-12-20T00:00:00Z"
last_verified_code_commit: "2239953"
last_source_change_commit: "223995326391f93a0cba1768ba8b98c0609ffab9"
last_source_change_at: "2026-12-17T12:16:50+07:00"
source_fingerprint: "sha256:34d8bfb77444e98734fb40428ab330f433890b546d2d3fcc834076135a367dd5"
---

# Git projects in the Commit panel

## Purpose and boundaries

Show all Git roots in a multi-repository workspace, not just roots with changes. This is the Commit panel, not the Sessions tree or the Local Changes view.

## Observable behavior

Build the list in repository order and count visible changed files for each root. Include the branch and worktree indicator where available. A clean repository stays visible with a zero count and a disabled selector.

When the selected project becomes clean, remove it as a commit target. Changing the target clears the selected files, so none carry into a different repository. If every root is clean, leave the list visible with no target. A workspace switch replaces stale rows. A single repository needs no project selector; non-Git folders are not candidates.

## Code map

- `ui/ide/features/vcs/CommitProjectPicker.tsx`: builds choices in `projectChoices`.
- `ui/ide/features/vcs/ProjectRadioList.tsx`: renders the selectable and disabled rows.
- `ui/ide/features/vcs/CommitView.tsx`: clears the file selection when the target changes.
- `ui/ide/features/vcs/changes.ts`: resolves the active target in `commitTarget`.

## Verification

`changeProjects.test.ts` exercises targeting. `commitProjectPicker.test.tsx` covers mixed clean/dirty roots, all-clean state and workspace changes. Confirm that a clean folder can still host a new agent session independently.

## Related documentation

- [Launch an agent, select a profile and reopen work](../workflows/agent-start.md)
- [Index exclusions and scan cancellation](indexing.md)

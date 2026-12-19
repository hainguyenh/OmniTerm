---
schema_version: 1
id: "architecture.workspace-storage"
title: "Private workspace state"
kind: "architecture"
status: "verified"
summary: "Look here for folder keys, private data, legacy reads and database contention in ide-core."
tags: ["metadata", "redb", "workspace"]
source_paths: ["crates/ide-core/src/lib.rs", "crates/ide-core/src/workspace_state.rs", "crates/ide-host/src/index_scope.rs", "crates/ide-host/src/ops/project.rs", "crates/ide-host/src/ops/vcs/commands.rs", "crates/ide-host/tests/vcs_shelf_roots.rs", "crates/ide-host/tests/workspaces.rs", "crates/ide-run/src/config.rs", "crates/ide-run/src/go.rs", "crates/ide-run/tests/config.rs", "crates/ide-run/tests/detect.rs", "crates/ide-run/tests/import_vscode.rs", "crates/ide-vcs/src/changelists.rs", "crates/ide-workspace/src/settings.rs", "crates/ide-workspace/src/workspace.rs", "src-tauri/src/ipc_workspace_connection_tests.rs", "src-tauri/src/workspace_connections.rs", "src-tauri/src/workspace_connections_write.rs", "src-tauri/src/workspace_connections_write_tests.rs", "ui/workbench/connections/ConnectionFormDialog.tsx", "ui/workspaceAPI.ts"]
related_specs: ["feature.indexing", "feature.commit-projects"]
last_doc_update_at: "2026-12-20T00:00:00Z"
last_verified_at: "2026-12-20T00:00:00Z"
last_verified_code_commit: "2239953"
last_source_change_commit: "223995326391f93a0cba1768ba8b98c0609ffab9"
last_source_change_at: "2026-12-17T12:16:50+07:00"
source_fingerprint: "sha256:50a9da05b8b4300c2a1f0fd25acf0f5cad542ca8a623eabc9daf5082872c883b"
---

# Private workspace state

## Purpose and boundaries

Opening or editing a workspace should not add private project metadata to a checkout. Explicitly shared run configurations and exports are separate operations.

## Observable behavior

1. Use the canonical project path when available, otherwise the absolute path supplied by the caller. Hash it to select `com.omniterm.app/workspace-state/<folder-key>/metadata.redb` in application data. Identically named folders under different roots remain independent.
2. Check the database first for each private record. If absent, read legacy data when supported. A private save writes the database, not `.omniterm` or `.gitignore`. It does not delete old metadata. Detaching a workspace writes an empty record that hides the legacy `workspace.json` without deleting it.
3. Use app data for project settings, attachments, index scope, connection definitions, changelists and local run configurations. Shelves and default Go output live alongside the database. **Store as project file** is an explicit exception.

A competing database handle triggers short retries (10 ms intervals for about 250 ms). Unrelated errors do not use that retry loop. An I/O failure reading the index scope must not expand the scope or overwrite the record. Successfully read but malformed scope JSON follows the older missing-record behavior instead.

## Code map

- `crates/ide-core/src/workspace_state.rs`: derives storage locations and implements `open_with_retry` and record access.
- `crates/ide-workspace/src/workspace.rs`: manages folder attachments and their legacy fallback.
- `crates/ide-workspace/src/settings.rs`: reads and writes the project settings layer.
- `crates/ide-host/src/ops/project.rs`: stores changelists and the workspace tombstone.
- `src-tauri/src/workspace_connections_write.rs`: writes private connection definitions.
- `crates/ide-run/src/config.rs`: distinguishes local and shared run configuration saves.
- `crates/ide-host/src/index_scope.rs`: separates unavailable storage from a missing scope.

## Verification

Check `attachment_updates_do_not_touch_legacy_files_or_ignore_rules` and `an_exclusive_workspace_handle_can_be_released_during_retry`. Compare the I/O error and malformed-data cases in the index scope tests. For an upgrade, reopen a legacy project after saving newer settings and compare the original ignore file byte for byte.

## Related documentation

- [Index exclusions and scan cancellation](../features/indexing.md)
- [Git projects in the Commit panel](../features/commit-projects.md)

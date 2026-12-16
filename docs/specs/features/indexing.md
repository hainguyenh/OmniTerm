---
schema_version: 1
id: "feature.indexing"
title: "Index exclusions and scan cancellation"
kind: "feature"
status: "verified"
summary: "Start in projectIndexing and ide-index for the build template, search masks or Stop Scan."
tags: ["index", "search", "cancel"]
source_paths: ["crates/ide-core/src/event.rs", "crates/ide-core/src/settings.rs", "crates/ide-host/src/index_scope.rs", "crates/ide-host/src/ops/project.rs", "crates/ide-host/src/ops/search.rs", "crates/ide-host/src/project.rs", "crates/ide-host/tests/index_exclusions.rs", "crates/ide-index/src/filter.rs", "crates/ide-index/src/lib.rs", "crates/ide-index/src/tests.rs", "crates/ide-index/src/worker.rs", "crates/ide-search/src/engine.rs", "crates/ide-search/src/files.rs", "crates/ide-search/src/ignored.rs", "crates/ide-search/src/lib.rs", "crates/ide-search/src/mask.rs", "src-tauri/src/ide/project_bridge.rs", "ui/ide/features/settings/dialog/SettingsDialog.tsx", "ui/ide/features/settings/model/__tests__/indexSettings.test.ts", "ui/ide/features/settings/model/indexSchema.ts", "ui/ide/features/settings/model/schema.ts", "ui/ide/features/settings/pages/indexing.tsx", "ui/ide/workbench/StatusBar.module.css", "ui/ide/workbench/StatusBar.tsx", "ui/ide/workbench/__tests__/stopScan.test.tsx", "ui/ide/workbench/tasks.ts", "ui/platform/indexScope.ts", "ui/workbench/__tests__/projectIndexing.test.ts", "ui/workbench/projectIndexing.ts"]
related_specs: ["architecture.workspace-storage", "feature.commit-projects"]
last_doc_update_at: "2026-12-16T06:52:42+00:00"
last_verified_at: "2026-12-16T06:52:42+00:00"
last_verified_code_commit: "fddf984a47ada4c5c0fffa0c392e270220c3d1e7"
last_source_change_commit: "f17bc1ea2ced20374a6432b22624dce918bb143d"
last_source_change_at: "2026-12-16T11:31:50+07:00"
source_fingerprint: "sha256:03b838e69d063f4615cf9bf70864c8ff6ee91075a95c18e04d9321044c127b20"
---

# Index exclusions and scan cancellation

## Purpose and boundaries

Avoid walking generated dependencies by default and allow cancellation without closing a project. These filters are not a rule for hiding files from the project tree or configuring language servers.

## Observable behavior

1. When no project is indexed, the trusted-workspace prompt offers **Index**, **Exclusions…** and **Not Now**. Reviewing settings is not consent to start a scan.
2. In **Settings > Code > Analysis > Indexing**, **Add build template** appends missing patterns without replacing user choices. The defaults cover Cargo output and caches, `node_modules`, package-manager and framework caches, `dist` and the root `/build`. Files such as `build.rs` and `src/build/tool.ts` remain candidates.
3. Index updates and ordinary project searches apply exclusions. **Include ignored files** can search ignored or excluded paths without indexing them. Git metadata, ignored names and explicit search exclusions still apply.
4. **Stop Scan** on the status bar or in **Background Tasks** targets the current scan ID. Cancellation stops ongoing traversal or parsing, not the worker or file watcher. Committed work remains available unless the scope changes. **Index Project** starts another scan.

## Code map

- `ui/workbench/projectIndexing.ts`: offers the opening prompt.
- `ui/ide/features/settings/model/indexSchema.ts`: defines `BUILD_EXCLUDES` and the additive template.
- `crates/ide-core/src/settings.rs`: supplies corresponding native defaults.
- `crates/ide-host/src/project.rs`: combines project exclusions for indexing and search.
- `crates/ide-host/src/ops/search.rs`: applies the search override.
- `crates/ide-index/src/worker.rs`: tracks cancellation during the active pass.

## Verification

`indexSettings.test.ts` and `index_exclusions.rs` cover customization and generated paths. Check `a_cancelled_scan_stops_and_index_project_finishes_it_later` for restart and `stopScan.test.tsx` for stale controls. On a large project verify a completed source hit still opens after cancellation.

## Related documentation

- [Private workspace state](../architecture/workspace-storage.md)
- [Git projects in the Commit panel](commit-projects.md)

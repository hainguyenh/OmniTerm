---
schema_version: 1
id: "feature.indexing"
title: "Index exclusions and scan cancellation"
kind: "feature"
status: "verified"
summary: "Start in projectIndexing and ide-index for the build template, search masks or Stop Scan."
tags: ["index", "search", "cancel"]
source_paths: ["crates/ide-core/src/event.rs", "crates/ide-core/src/settings.rs", "crates/ide-host/src/index_scope.rs", "crates/ide-host/src/ops/nav.rs", "crates/ide-host/src/ops/project.rs", "crates/ide-host/src/ops/search.rs", "crates/ide-host/src/project.rs", "crates/ide-host/tests/index_exclusions.rs", "crates/ide-index/src/filter.rs", "crates/ide-index/src/lib.rs", "crates/ide-index/src/tests.rs", "crates/ide-index/src/worker.rs", "crates/ide-search/src/engine.rs", "crates/ide-search/src/files.rs", "crates/ide-search/src/ignored.rs", "crates/ide-search/src/lib.rs", "crates/ide-search/src/mask.rs", "crates/ide-search/src/references.rs", "src-tauri/src/ide/project_bridge.rs", "ui/ide/features/settings/components/Form.module.css", "ui/ide/features/settings/components/Form.tsx", "ui/ide/features/settings/components/SettingHelp.tsx", "ui/ide/features/settings/dialog/SettingsDialog.tsx", "ui/ide/features/settings/model/__tests__/indexSettings.test.ts", "ui/ide/features/settings/model/indexSchema.ts", "ui/ide/features/settings/model/schema.ts", "ui/ide/features/settings/pages/OptionsPage.tsx", "ui/ide/features/settings/pages/__tests__/indexing.test.tsx", "ui/ide/features/settings/pages/indexing.tsx", "ui/ide/features/settings/pages/spec.ts", "ui/ide/workbench/StatusBar.module.css", "ui/ide/workbench/StatusBar.tsx", "ui/ide/workbench/__tests__/stopScan.test.tsx", "ui/ide/workbench/tasks.ts", "ui/platform/indexScope.ts", "ui/workbench/__tests__/projectIndexing.test.ts", "ui/workbench/projectIndexing.ts", "ui/workbench/settings/settingsLayout.ts"]
related_specs: ["architecture.workspace-storage", "feature.commit-projects", "feature.settings-window", "workflow.chat-paths"]
last_doc_update_at: "2026-12-24T11:52:01Z"
last_verified_at: "2026-12-24T11:52:01Z"
last_verified_code_commit: "c2cf028"
last_source_change_commit: "570aeae32561e7d96c4eeff6c84c050f5a0bfb30"
last_source_change_at: "2026-12-24T18:45:46+07:00"
source_fingerprint: "sha256:fad3f377cbef2fac4d97c7b8836d567e60169d89c07cad95d6ef1db0b9aedff3"
---

# Index exclusions and scan cancellation

## Purpose and boundaries

Avoid walking generated dependencies by default and allow cancellation without closing a project. These filters are not a rule for hiding files from the project tree or configuring language servers.

## Observable behavior

1. When no project is indexed, the trusted-workspace prompt offers **Index**, **Exclusions…** and **Not Now**. Reviewing settings is not consent to start a scan.
2. In **Settings > Code > Indexing** (the IDE calls the group Languages & Frameworks), **Index exclusions** lists the patterns. The Code group is hidden until **Show IDE settings** is switched on in the Settings tree; search still finds the page. **Add build template** appends missing patterns without replacing user choices. Open an info button beside a setting to read its full description by hover, keyboard focus or tap. The defaults cover Cargo output and caches, `node_modules`, package-manager and framework caches, `dist` and the root `/build`. Files such as `build.rs` and `src/build/tool.ts` remain candidates.
3. Index updates and ordinary project searches apply exclusions, and an edit reaches the open index. **Include ignored files** can search ignored or excluded paths without indexing them. Git metadata, ignored names and explicit search exclusions still apply.
4. **Stop Scan** on the status bar or in **Background Tasks** targets the current scan ID. Cancellation stops ongoing traversal or parsing, not the worker or file watcher. Committed work remains available unless the scope changes. **Index Project** starts another scan.

The [chat attachment picker](../workflows/chat-paths.md) can perform its own short, names-only lookup inside a trusted checkout. Typing `@` neither starts the index nor removes the project’s search exclusions. Canceling that lookup is independent of **Stop Scan**.

## Code map

- `ui/workbench/projectIndexing.ts`: offers the opening prompt.
- `ui/ide/features/settings/model/indexSchema.ts`: defines `BUILD_EXCLUDES` and the additive template.
- `ui/workbench/settings/settingsLayout.ts`: places the Indexing page in the Code group, which the IDE settings switch hides.
- `crates/ide-core/src/settings.rs`: supplies corresponding native defaults.
- `crates/ide-host/src/project.rs`: combines project exclusions for indexing and search.
- `crates/ide-host/src/ops/search.rs`: applies the search override.
- `crates/ide-search/src/references.rs`: handles bounded name lookup for chat, including the case where indexing is off.
- `crates/ide-index/src/worker.rs`: tracks cancellation during the active pass.

## Verification

`indexSettings.test.ts` and `index_exclusions.rs` cover customization and generated paths. The Indexing page test covers named help, tooltip interaction, Escape and the unchanged project-scoped template action. Check `a_cancelled_scan_stops_and_index_project_finishes_it_later` for restart and `stopScan.test.tsx` for stale controls. On a large project verify a completed source hit still opens after cancellation.

## Related documentation

- [Private workspace state](../architecture/workspace-storage.md)
- [Git projects in the Commit panel](commit-projects.md)
- [Settings window: IDE settings, Git page, scopes and layout](settings-window.md)

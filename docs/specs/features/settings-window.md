---
schema_version: 1
id: "feature.settings-window"
title: "Settings window: IDE settings, Git page, scopes and layout"
kind: "feature"
status: "partial"
summary: "Hide IDE groups by default, read the six-part Version Control › Git page, and find scope, Reset and narrow-layout rules."
tags: ["settings", "git", "scope", "layout", "tokens"]
source_paths: ["ui/__tests__/settingsTokens.guard.test.ts", "ui/ide/features/github/settingsPages.ts", "ui/ide/features/settings/dialog/ScopeControls.tsx", "ui/ide/features/settings/dialog/SectionedPage.tsx", "ui/ide/features/settings/dialog/SettingsDialog.tsx", "ui/ide/features/settings/dialog/SettingsTree.tsx", "ui/ide/features/settings/dialog/__tests__/SettingsDialogLayout.test.tsx", "ui/ide/features/settings/model/__tests__/ideSettings.test.ts", "ui/ide/features/settings/model/__tests__/sections.test.ts", "ui/ide/features/settings/model/ideSettings.ts", "ui/ide/features/settings/model/sections.ts", "ui/ide/features/settings/model/staging.ts", "ui/ide/features/settings/pages/OmniTerm.module.css", "ui/ide/features/settings/pages/registry.tsx", "ui/ide/features/settings/pages/vcs.tsx", "ui/ide/features/settings/searchIndex.ts", "ui/ide/features/vcs/LogSettingsPage.tsx", "ui/ide/features/vcs/index.ts", "ui/ide/features/vcs/logSettingsOptions.ts", "ui/workbench/settings/__tests__/vcsSettingsPage.test.tsx", "ui/workbench/settings/activateOmniTermSettings.ts", "ui/workbench/settings/registerOmniTermSettingsPages.ts", "ui/workbench/settings/settingsLayout.ts", "ui/workbench/settings/settingsPageIds.ts"]
related_specs: ["feature.indexing", "feature.workbench-controls"]
last_doc_update_at: "2026-12-24T11:52:01Z"
last_verified_at: "2026-12-24T11:52:01Z"
last_verified_code_commit: "c2cf028"
last_source_change_commit: "570aeae32561e7d96c4eeff6c84c050f5a0bfb30"
last_source_change_at: "2026-12-24T18:45:46+07:00"
source_fingerprint: "sha256:54b965a49f137306b6c58a84c78ffad0c26f7805a24067262e7f87af3540cddc"
---

# Settings window: IDE settings, Git page, scopes and layout

## Purpose and boundaries

Keeps the settings window short for everyday use, puts Git settings on one page, and gives every page the same scope, Reset and layout rules. Out of scope: what each setting does, and the agent-chat settings beyond their page.

## Observable behavior

- **Show IDE settings.** A switch in the tree footer, off by default. Off, the Editor, Code and Run groups are left out of the tree; their values are kept. Search still looks through every group, and a page opened by a link stays listed while it is shown. The switch appears only when the window defines those groups, as OmniTerm does at start-up.
- **Git page.** Version Control › Git holds six sections in this order: Git, Git Utilities, Log, Shelf, Issue Navigation and GitHub. Old page ids (`vcs.shelf`, `vcs.issueNavigation`, `vcs.log`, `vcs.github` and `vcs.omnitermGit`) open Git and scroll to their section. The scroll follows until the user clicks, scrolls or types.
- **Search.** Matches section titles, keywords and option labels. A search that matches a section opens the page at that section.
- **Scope.** Git, Shelf and Issue Navigation offer **Global** and **This project**. Project scope needs an open project and is not offered for new projects. The other sections apply at once and show no switch.
- **Reset.** Appears in the page header only when the page has unsaved changes. It drops those unsaved changes for the page. It does not restore saved values to defaults. All Git sections share one Reset.
- **Narrow layout.** At 640 px or less, the page list sits above the page, and the split cannot be dragged or saved. The same tree is used at every width, so an open page and its unsaved changes survive a resize.
- **Theme values only.** Page bodies use IDE design tokens, so the Accent setting applies. They do not use terminal `--theme-*` variables, literal colours or theme-scaled utilities.

## Code map

- `ui/ide/features/settings/model/ideSettings.ts`: the switch, its stored value and the hidden groups.
- `ui/workbench/settings/settingsLayout.ts`: names the groups the switch hides.
- `ui/ide/features/settings/model/sections.ts` and `dialog/SectionedPage.tsx`: section registry and rendering.
- `ui/ide/features/settings/pages/vcs.tsx`, `ui/ide/features/vcs/index.ts`, `ui/ide/features/github/settingsPages.ts`: the six sections.
- `ui/ide/features/settings/model/staging.ts`: `splitPageTarget` (old ids) and `resetPage`.
- `ui/ide/features/settings/dialog/ScopeControls.tsx` and `SettingsDialog.tsx`: scope switch, Reset and narrow layout.
- `ui/ide/features/settings/pages/OmniTerm.module.css`: shared page styles.

## Verification

`ideSettings.test.ts`, `sections.test.ts`, `SettingsDialogLayout.test.tsx` and `vcsSettingsPage.test.tsx` cover the switch, the section links, search and the narrow layout. `ui/__tests__/settingsTokens.guard.test.ts` lists the page files that must use IDE tokens. Checked in a headless browser with demo data, in dark and light themes and at 600 px and 375 px. Not verified: the desktop app, high contrast, touch on a real phone.

## Related documentation

- [Index exclusions and scan cancellation](indexing.md)
- [Project, appearance and Always Awake controls](workbench-controls.md)

## Known limitations and open questions

- The guard test covers only the listed page files. Web Access pages still use `--theme-*` classes and are not checked.
- The nine new labels are translated in all eight catalogues, but a native speaker has not checked them. Older settings text has no catalogue entry.

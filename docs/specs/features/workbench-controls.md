---
schema_version: 1
id: "feature.workbench-controls"
title: "Project, appearance and Always Awake controls"
kind: "feature"
status: "verified"
summary: "Find the TLR paper treatment, titlebar controls, theme menu and Always Awake dialog sizing."
tags: ["titlebar", "appearance", "layout"]
source_paths: ["src-tauri/builtinThemes/terminalPaper.json", "ui/__tests__/terminalPaperTheme.test.tsx", "ui/components/themeRemix/ThemePreview.tsx", "ui/features/always-awake/AlwaysAwakeModal.test.tsx", "ui/features/always-awake/AlwaysAwakeModal.tsx", "ui/ide/editor/core/view/EditorArea.tsx", "ui/ide/features/welcome/ProjectPopup.module.css", "ui/main.tsx", "ui/platform/theme/unifiedTheme.ts", "ui/terminalPaper.css", "ui/workbench/__tests__/workspaceTitleItems.test.tsx", "ui/workbench/titlebar/ProjectFilterItem.tsx", "ui/workbench/titlebar/ThemePickerButton.tsx", "ui/workbench/titlebar/TitlePopupList.tsx", "ui/workbench/titlebar/__tests__/themePicker.test.tsx", "ui/workbench/titlebar/themeEntries.ts"]
related_specs: ["workflow.agent-start"]
last_doc_update_at: "2026-12-20T00:00:00Z"
last_verified_at: "2026-12-20T00:00:00Z"
last_verified_code_commit: "2239953"
last_source_change_commit: "223995326391f93a0cba1768ba8b98c0609ffab9"
last_source_change_at: "2026-12-17T12:16:50+07:00"
source_fingerprint: "sha256:ad16e591c5c2037407ddf11f21c04260a93d2572e28c2e1e0939f9d36ccee195"
---

# Project, appearance and Always Awake controls

## Purpose and boundaries

Keep small visual affordances local to their control. These changes do not alter session filtering, power management or global menu behavior.

## Observable behavior

The project filter uses a 16 px theme-accent folder outline with a transparent interior for **All projects** and a selected project. The appearance menu uses a pointer over selectable themes without making headings interactive. Keyboard navigation still works.

The Always Awake panel requests 28.8 rem instead of 24 rem, capped at the width of the padded viewport. Its scheduling behavior is unchanged.

Choose **TLR** in light or dark mode for the fine grid, warm corner tint and square controls. This restores the v0.1.15 paper treatment on the current workbench. The fine grid adapts from 64 px to 44 px on smaller screens and also covers empty editor areas, panes, tool windows and the agent header. Radio buttons stay round. Dialog titles use Orbitron. Unless Appearance sets a UI font, UI text uses the bundled JetBrains Mono. Dialog buttons and focused controls keep distinct outlines. The terminal’s ANSI palette and user font preference are unchanged. Switching to another theme removes the treatment.

## Code map

- `ui/workbench/titlebar/ProjectFilterItem.tsx`: renders the project-filter outline.
- `ui/workbench/titlebar/ThemePickerButton.tsx`: opts into the clickable item cursor.
- `ui/workbench/titlebar/TitlePopupList.tsx`: applies `pointerRows` only to option rows.
- `ui/features/always-awake/AlwaysAwakeModal.tsx`: caps the wider panel within its container.

- `ui/terminalPaper.css` and `ui/platform/theme/unifiedTheme.ts`: scope the paper treatment to TLR.
- `ui/components/themeRemix/ThemePreview.tsx`: apply the same treatment to the TLR preview.

## Verification

Check both TLR variants in `terminalPaperTheme.test.tsx`. Switch between TLR and a different theme in the workbench and Theme Remix. Confirm the grid never obscures terminal content or breaks dialog focus.

Use `workspaceTitleItems.test.tsx`, `themePicker.test.tsx` and `AlwaysAwakeModal.test.tsx`. In the desktop app, compare the outline on light and dark backgrounds, use arrows and Enter on a theme, then check a narrow window.

## Related documentation

- [Launch an agent, select a profile and reopen work](../workflows/agent-start.md)

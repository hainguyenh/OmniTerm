---
schema_version: 1
id: "feature.workbench-controls"
title: "Project, appearance and Always Awake controls"
kind: "feature"
status: "verified"
summary: "Find the TLR paper treatment, titlebar controls, theme menu and Always Awake dialog sizing."
tags: ["titlebar", "appearance", "layout"]
source_paths: ["src-tauri/builtinThemes/terminalPaper.json", "ui/__tests__/terminalPaperTheme.test.tsx", "ui/components/themeRemix/ThemePreview.tsx", "ui/features/always-awake/AlwaysAwakeModal.test.tsx", "ui/features/always-awake/AlwaysAwakeModal.tsx", "ui/ide/editor/core/view/EditorArea.tsx", "ui/ide/features/welcome/ProjectPopup.module.css", "ui/main.tsx", "ui/platform/theme/unifiedTheme.ts", "ui/terminalPaper.css", "ui/workbench/StatusBarGitWidget.tsx", "ui/workbench/__tests__/StatusBarWidgets.test.tsx", "ui/workbench/__tests__/activeGitContext.test.tsx", "ui/workbench/__tests__/workspaceTitleItems.test.tsx", "ui/workbench/activeGitContext.ts", "ui/workbench/footerGitModel.ts", "ui/workbench/titlebar/ProjectFilterItem.tsx", "ui/workbench/titlebar/ThemePickerButton.tsx", "ui/workbench/titlebar/TitlePopupList.tsx", "ui/workbench/titlebar/__tests__/themePicker.test.tsx", "ui/workbench/titlebar/themeEntries.ts", "ui/workbench/awake/AwakeStripeButton.tsx", "ui/workbench/awake/__tests__/AwakeStripeButton.test.tsx", "ui/workbench/stripe/StripeButton.tsx", "ui/workbench/stripe/stripeButton.css", "ui/workbench/useFooterGit.ts"]
related_specs: ["workflow.agent-start"]
last_doc_update_at: "2026-12-25T06:19:00Z"
last_verified_at: "2026-12-25T06:19:00Z"
last_verified_code_commit: "9772a52"
last_source_change_commit: "08f95f32a3597eec985682575a2052cf2497181b"
last_source_change_at: "2026-12-24T18:44:19+07:00"
source_fingerprint: "sha256:04518f9e5a4d6320be196a9f449253986a480fbccb69ff9c76873a0139c6f15a"
---

# Project, appearance and Always Awake controls

## Purpose and boundaries

Keep small visual affordances local to their control. These changes do not alter session filtering, power management or global menu behavior.

## Observable behavior

The project filter uses a 16 px theme-accent folder outline with a transparent interior for **All projects** and a selected project. The appearance menu uses a pointer over selectable themes without making headings interactive. Keyboard navigation still works.

In a multi-project workspace, the status bar and title bar Git branch follows the focused agent chat tab (its worktree if present, or the project picked for a new chat), before terminal sessions, active editor files, and the default project. A waiting chat tab resolves to its underlying terminal session ID.

The Always Awake dialog is a window like Settings: it has the same title bar, corners and controls, does not dim or blur the app, and a click outside does not close it. It is 460 px wide, capped at the viewport. It opens with two switches, **Always awake** and **Allow screen sleep (but not the device)** (on by default), above the mode and the schedule. The switch at the bottom left turns the whole feature off and keeps its configuration. No switch applies or closes the dialog; only **Save** applies, and it also closes the dialog. The active mode counts working terminals and chats and has no end time; the schedule can be set only in **Always during schedule**.

The Always Awake button on the right stripe, under Notifications, is coloured while the feature is on and shows a dot while it keeps the machine awake. It is built on the shared stripe button in `ui/workbench/stripe/`; the stripe button styles no longer live in an Always Awake stylesheet.

Choose **TLR** in light or dark mode for the fine grid, warm corner tint and square controls. This restores the v0.1.15 paper treatment on the current workbench. The fine grid adapts from 64 px to 44 px on smaller screens and also covers empty editor areas, panes, tool windows and the agent header. Radio buttons stay round. Dialog titles use Orbitron. Unless Appearance sets a UI font, UI text uses the bundled JetBrains Mono. Dialog buttons and focused controls keep distinct outlines. The terminal’s ANSI palette and user font preference are unchanged. Switching to another theme removes the treatment.

## Code map

- `ui/workbench/titlebar/ProjectFilterItem.tsx`: renders the project-filter outline.
- `ui/workbench/titlebar/ThemePickerButton.tsx`: opts into the clickable item cursor.
- `ui/workbench/titlebar/TitlePopupList.tsx`: applies `pointerRows` only to option rows.
- `ui/features/always-awake/AlwaysAwakeModal.tsx`: the dialog, built on the shared `Dialog`.
- `ui/workbench/awake/AwakeStripeButton.tsx`: the right-stripe button, built on the shared `StripeButton`.
- `ui/workbench/stripe/StripeButton.tsx` and `stripeButton.css`: the shared stripe button for built-in features.

- `ui/terminalPaper.css` and `ui/platform/theme/unifiedTheme.ts`: scope the paper treatment to TLR.
- `ui/components/themeRemix/ThemePreview.tsx`: apply the same treatment to the TLR preview.
- `ui/workbench/activeGitContext.ts`, `footerGitModel.ts`, `StatusBarGitWidget.tsx`, `useFooterGit.ts`: resolve the active Git repository from the focused chat tab, terminal, editor file, or default folder.

## Verification

Check both TLR variants in `terminalPaperTheme.test.tsx`. Switch between TLR and a different theme in the workbench and Theme Remix. Confirm the grid never obscures terminal content or breaks dialog focus.

Use `workspaceTitleItems.test.tsx`, `themePicker.test.tsx`, `AlwaysAwakeModal.test.tsx`, `AwakeStripeButton.test.tsx`, `activeGitContext.test.tsx` and `StatusBarWidgets.test.tsx`. In the desktop app, compare the outline on light and dark backgrounds, use arrows and Enter on a theme, then check a narrow window.

## Related documentation

- [Launch an agent, select a profile and reopen work](../workflows/agent-start.md)

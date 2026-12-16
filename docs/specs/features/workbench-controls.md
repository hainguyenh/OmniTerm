---
schema_version: 1
id: "feature.workbench-controls"
title: "Project, appearance and Always Awake controls"
kind: "feature"
status: "verified"
summary: "Check titlebar components for icon fills, theme pointer behavior and the Always Awake dialog width."
tags: ["titlebar", "appearance", "layout"]
source_paths: ["ui/features/always-awake/AlwaysAwakeModal.test.tsx", "ui/features/always-awake/AlwaysAwakeModal.tsx", "ui/ide/features/welcome/ProjectPopup.module.css", "ui/workbench/__tests__/workspaceTitleItems.test.tsx", "ui/workbench/titlebar/ProjectFilterItem.tsx", "ui/workbench/titlebar/ThemePickerButton.tsx", "ui/workbench/titlebar/TitlePopupList.tsx", "ui/workbench/titlebar/__tests__/themePicker.test.tsx", "ui/workbench/titlebar/themeEntries.ts"]
related_specs: ["workflow.agent-start"]
last_doc_update_at: "2026-12-16T06:52:42+00:00"
last_verified_at: "2026-12-16T06:52:42+00:00"
last_verified_code_commit: "fddf984a47ada4c5c0fffa0c392e270220c3d1e7"
last_source_change_commit: "1ac569dff7c51b5ac86e7b52c4e08b86e2bb8a20"
last_source_change_at: "2026-12-12T15:04:28+07:00"
source_fingerprint: "sha256:89ccc8de9f48ec62cd18add24f7d31eca0c8469f00807317799ce7bac29c5857"
---

# Project, appearance and Always Awake controls

## Purpose and boundaries

Keep small visual affordances local to their control. These changes do not alter session filtering, power management or global menu behavior.

## Observable behavior

The project filter uses a 16 px theme-accent folder outline with a transparent interior for **All projects** and a selected project. The appearance menu uses a pointer over selectable themes without making headings interactive. Keyboard navigation still works.

The Always Awake panel requests 28.8 rem instead of 24 rem, capped at the width of the padded viewport. Its scheduling behavior is unchanged.

## Code map

- `ui/workbench/titlebar/ProjectFilterItem.tsx`: renders the project-filter outline.
- `ui/workbench/titlebar/ThemePickerButton.tsx`: opts into the clickable item cursor.
- `ui/workbench/titlebar/TitlePopupList.tsx`: applies `pointerRows` only to option rows.
- `ui/features/always-awake/AlwaysAwakeModal.tsx`: caps the wider panel within its container.

## Verification

Use `workspaceTitleItems.test.tsx`, `themePicker.test.tsx` and `AlwaysAwakeModal.test.tsx`. In the desktop app, compare the outline on light and dark backgrounds, use arrows and Enter on a theme, then check a narrow window.

## Related documentation

- [Launch an agent, select a profile and reopen work](../workflows/agent-start.md)

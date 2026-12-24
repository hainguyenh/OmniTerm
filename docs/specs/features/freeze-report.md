---
schema_version: 1
id: "feature.freeze-report"
title: "Freeze report"
kind: "feature"
status: "verified"
summary: "Record main-thread freezes over 200 ms locally and copy or clear the report from Find Action."
tags: ["perf", "freeze", "diagnostics", "actions"]
source_paths: ["ui/ide/features/perf/freezes.ts", "ui/ide/features/perf/freezeReport.ts", "ui/ide/features/perf/freezeFeature.ts", "ui/ide/features/perf/events.ts", "ui/ide/features/perf/__tests__/freezes.test.ts", "ui/ide/features/perf/__tests__/freezeFeature.test.ts", "ui/workbench/activateWorkbenchFeatures.ts", "ui/workbench/__tests__/activateWorkbenchFeatures.test.ts", "ui/workbench/WorkbenchFrame.tsx", "ui/web/webFeatures.ts"]
related_specs: ["feature.agent-chat"]
last_doc_update_at: "2026-12-24T18:35:34Z"
last_verified_at: "2026-12-24T18:35:34Z"
last_verified_code_commit: "75cef49"
last_source_change_commit: "4782069f5685b3850604a2c14699dc609a0502fd"
last_source_change_at: "2026-12-25T01:35:22+07:00"
source_fingerprint: "sha256:6661b5703c08d909a27d318480dd5bcd16b6d9a771bbe43d8d0c0ae0d1568f7c"
---

# Freeze report

## Purpose and boundaries

Records when a desktop workbench window's main thread is busy for more than 200 ms and which app script code was running, keeping the entries on this computer for bug reports. Nothing is sent over the network.

Out of scope: the rest of the `perf` feature (memory indicator and dev overlay), which stays unmounted in `WORKBENCH_STEPS`, and browser windows started by `activateWebFeatures`, which do not mount the recorder.

## Observable behavior

- **Freeze threshold and signals.** Any entry with duration strictly greater than `200` ms counts as a freeze (`200` ms is ignored; `201` ms is recorded). The recorder observes `PerformanceObserver` with `buffered: true`, preferring `long-animation-frame` and falling back to `longtask` when the first is unsupported. A `longtask` entry provides no blocking duration (`blockingMs: null`) and no script list (`scripts: []`). Where `PerformanceObserver` is missing or supports neither entry type (such as WebKit), recording does nothing.
- **What is stored.** Up to the last `200` freezes are stored in `localStorage` under `omniterm.perf.freezes`. Each freeze holds:
  - `at`: epoch time in ms when the freeze started;
  - `ms`: rounded duration in ms, capped at one hour;
  - `blockingMs`: rounded `blockingDuration` in ms when present, otherwise `null`;
  - `visible`: `true` only when the window stayed visible throughout the freeze;
  - `scripts`: up to the `3` longest scripts, longest first. Each script holds `file` (name of a script file the app itself served, empty otherwise), `pos` (non-negative safe integer character position, only when `file` is non-empty, otherwise `null`), `fn` (a plain function name of limited length, empty otherwise), `type` (`user-callback`, `event-listener`, `resolve-promise`, `reject-promise`, `classic-script`, `module-script`, or `other`), and `ms` (rounded duration).
- **What is never stored.** Full URLs, paths, query strings, fragments, third-party origins, `blob:` or `data:` script URLs, element IDs, `invoker` text, entry names, attribution fields, and any text shown in the app are dropped.
- **When writes happen.** New freezes wait in memory and flush after `1000` ms, appending to whatever is already in `localStorage` (so multiple windows can write to the same key). Pending freezes also flush immediately when the page hides (`visibilitychange` to `hidden`), on `pagehide`, and when the recorder stops.
- **Damaged or refused storage.** On read, invalid JSON, non-arrays, values over `500_000` characters, and malformed records are dropped; bad script fields are sanitized. If `setItem` throws, pending freezes stay in memory and retry on the next save. Errors from `getItem` or `removeItem` are caught and ignored.
- **Hidden windows.** Entries delivered while `document.visibilityState === "hidden"` are ignored, and entries that ended before the window became visible are skipped. A freeze that began while hidden and ended after the window became visible is recorded with `visible: false`.
- **Actions.** Users run both actions from **Find Action…** (`navigate.findAction`, category **Help**):
  - **Copy Freeze Report** (`perf.copyFreezeReport`, keywords `freeze`, `lag`, `slow`, `hang`, `diagnostics`): formats the stored and pending freezes, copies the text to the clipboard, and shows `Freeze report copied` with the count (or an error notice `Could not copy the freeze report` if the clipboard write fails).
  - **Clear Freeze Report** (`perf.clearFreezeReport`, keywords `freeze`, `lag`, `reset`): clears pending and stored freezes and shows `Freeze report cleared`.
- **Report format.** Plain text starting with `OmniTerm freeze report` and `Freezes over 200 ms: {count} (the last 200 are kept). Times are UTC.` When empty, it prints `No freezes recorded.` Otherwise it prints:
  - A summary (`By script and function (count, total, longest):`) grouping scripts by `{file}:{pos} {fn}` (using `(unknown file)` when `file` is empty, omitting `:pos` when `pos` is `null`, `(anonymous)` when `fn` is empty, and `(no script detail)` when a freeze has no scripts), sorted by most total time first.
  - Details (`Freezes, newest first:`) sorted by `at` descending. Each entry prints the UTC ISO timestamp, `{ms} ms`, optional `blocking {blockingMs} ms`, and `window visible` or `window not visible throughout`, followed by indented script lines with location, `({type})`, and `{ms} ms`.

## Code map

- `ui/ide/features/perf/freezes.ts`: constants (`FREEZE_MS`, `MAX_FREEZES`, `STORAGE_KEY`, `SAVE_DELAY_MS`), field filtering, storage merge and error handling, visibility filtering, `readFreezes`, `clearFreezes`, and `startFreezeRecorder`.
- `ui/ide/features/perf/events.ts`: `supportsEntryType` check for `PerformanceObserver.supportedEntryTypes`.
- `ui/ide/features/perf/freezeReport.ts`: `freezeReport` plain-text formatter, summary totals, and newest-first ordering.
- `ui/ide/features/perf/freezeFeature.ts`: `activateFreezeRecorder` and the two actions (`perf.copyFreezeReport`, `perf.clearFreezeReport`).
- `ui/workbench/activateWorkbenchFeatures.ts`: mounts `activateFreezeRecorder` at launch in `WORKBENCH_STEPS` as `'freeze-recorder'`, without mounting `perf`.
- `ui/workbench/WorkbenchFrame.tsx`: calls `activateWorkbenchFeatures` for the desktop workbench frame.
- `ui/web/webFeatures.ts`: browser feature list; does not mount `activateFreezeRecorder`.

## Verification

Unit tests cover the behavior below. The recorder has not been checked in the desktop app yet.


- `ui/ide/features/perf/__tests__/freezes.test.ts`: 200 ms threshold, top 3 script sorting, position/file/field sanitization, privacy filtering, 200-entry cap, corrupt and refused storage, 1000 ms batching and cross-window append, `pagehide` and `visibilitychange` flushes, hidden-window filtering, `long-animation-frame` and `longtask` fallback, unsupported browsers, dispose, clear, and report formatting.
- `ui/ide/features/perf/__tests__/freezeFeature.test.ts`: `perf.copyFreezeReport`, `perf.clearFreezeReport`, clipboard failure notice, unregister on dispose, and all 8 action strings present in all 8 locale catalogs.
- `ui/workbench/__tests__/activateWorkbenchFeatures.test.ts`: asserts `'freeze-recorder'` is in `WORKBENCH_STEPS` and `'perf'` is not.

## Related documentation

- [Queued messages, argument hints, rename and rewind in chats](agent-chat.md)

## Known limitations

- Slow backend work that leaves the window's main thread responsive is not recorded.
- Function names are shortened in release builds, so interpreting a character position (`pos`) requires the bundle files from that same build.
- WebKit does not report `long-animation-frame` or `longtask`, so no freezes are recorded there.
- When only `longtask` is available, entries have no blocking duration or script breakdown.
- Only the workbench window records. Other desktop windows, such as Settings and detached terminals, do not mount the workbench features.
- Browser windows mounted through `ui/web/webFeatures.ts` do not mount the freeze recorder.

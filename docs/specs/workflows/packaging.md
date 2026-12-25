---
schema_version: 1
id: "workflow.packaging"
title: "Manual desktop packages and version checks"
kind: "workflow"
status: "verified"
summary: "Use the manual-build workflow and release scripts to trace the selected packages, version, Windows logo and target clean-up."
tags: ["actions", "version", "installer"]
source_paths: [".github/workflows/build-release.yml", ".github/workflows/manual-build.yml", ".github/workflows/test-gate.yml", "Cargo.lock", "Cargo.toml", "assets/OmniTerm-Logo-Original.png", "crates/app-core/Cargo.toml", "crates/app-protocol/Cargo.toml", "crates/ide-agent/Cargo.toml", "crates/ide-app/src/commands/app.rs", "crates/ide-app/src/commands/window.rs", "crates/ide-core/Cargo.toml", "package.json", "scripts/ReleasePackaging.ps1", "scripts/__tests__/app-assets.test.mjs", "scripts/__tests__/clean-target-fixtures.mjs", "scripts/__tests__/clean-target-sweep.test.mjs", "scripts/__tests__/clean-target-use.test.mjs", "scripts/__tests__/clean-target.test.mjs", "scripts/__tests__/manual-build-workflow.test.mjs", "scripts/__tests__/nsis-finish.test.mjs", "scripts/__tests__/release-gate.test.mjs", "scripts/clean-target-scan.mjs", "scripts/clean-target-use.mjs", "scripts/clean-target.mjs", "scripts/generate-app-assets.mjs", "scripts/pre-push-check.mjs", "scripts/release-gate.mjs", "scripts/release-notes.mjs", "scripts/__tests__/release-notes.test.mjs", "scripts/run-rust-coverage.mjs", "scripts/sync-tauri-version.mjs", "src-tauri/Cargo.toml", "src-tauri/tauri.conf.json", "src-tauri/windows/installer-hooks.nsh", "scripts/free-dev-port.mjs", "src-tauri/tauri.dev.conf.json", "vite.config.ts", ".vscode/launch.json", "scripts/__tests__/dev-instance-config.test.mjs", "scripts/__tests__/free-dev-port.test.mjs"]
related_specs: ["feature.workbench-controls"]
last_doc_update_at: "2026-12-24T20:05:26Z"
last_verified_at: "2026-12-24T20:44:20Z"
last_verified_code_commit: "9772a52"
last_source_change_commit: "9772a524de9cd5490cf91549c9e11a4bf3961251"
last_source_change_at: "2026-12-25T03:11:12+07:00"
source_fingerprint: "sha256:97742649be0c3df4e0dbc5a3263d500efa2aa93ddb7d9548ac5636b8b8026f48"
---

# Manual desktop packages and version checks

## Purpose and boundaries

Use **Manual Build & Package** to build artifacts from one selected ref without creating a release or tag. Use **Build & Release** for commits that passed CI on the default branch (`master`). A checked platform controls whether its format flags are considered. The indented labels are ordinary independent Actions inputs.

## Observable behavior

1. **Manual Build & Package** defaults to Windows, the NSIS installer and portable ZIP. Portable EXE, Linux, AppImage, Debian and macOS start unchecked.
2. Resolve the requested ref once. The planning job checks five app version declarations and selects a matrix at that commit. No platform or a Windows/Linux platform without a format is an error. Children of a disabled platform do not select it.
3. Compile once per enabled platform. Request NSIS only when selected; portable-only Windows builds skip bundling. The ZIP supplies the executable and required resources. A standalone EXE needs an existing resource layout. Linux supports AppImage and DEB separately or together. macOS produces an Apple Silicon DMG.
4. Generate the icon from the app logo before building. Both NSIS setup and uninstall use `icons/icon.ico`. About and app information display the host package version, not the embedded IDE version.
5. On the interactive NSIS finish page, **Create desktop shortcut** is available but unchecked. The **Run OmniTerm** default and silent or passive installation behavior are unchanged.

App versions belong to `package.json`, the Tauri config and manifest, and the app-core and app-protocol manifests. Keep the corresponding three local Cargo lock entries in sync. The version checker validates the five declarations, not the entire lockfile.

## Development start

- `pnpm dev` and `pnpm dev:frontend` free the dev port, then run `vite --config vite.config.ts`. The config is named so that a `vite.config.js` left by `tsc -b` is not used.
- The dev server port is 5183. `vite.config.ts` (`server.port`, `strictPort`), `src-tauri/tauri.conf.json` (`devUrl` and the dev CSP) and `DEV_PORT` in `scripts/free-dev-port.mjs` all use it.
- `scripts/free-dev-port.mjs` lists what listens on 5183 and reads each process's command line. It stops only a Vite started from this checkout's `node_modules`. Any other listener, such as another project's dev server or an installed OmniTerm's, is reported and left running. The script still exits 0.
- `pnpm tauri:dev` adds `src-tauri/tauri.dev.conf.json`, whose identifier `com.omniterm.dev` replaces `com.omniterm.app`. App data, the single-instance lock and the terminal session daemon (`<app data>/sessiond`) follow the identifier, so the dev copy runs beside an installed OmniTerm. All checkouts share this dev identity. Both main windows are titled **OmniTerm**. Files in the home folder are shared: installing or removing an agent's status line bridge from the dev copy changes it for the installed app too.
- `.vscode/launch.json` runs `pnpm run tauri:dev` for the debugger.

## Build size and target clean-up

- The root `Cargo.toml` gives the dev profile line-table debug info for OmniTerm's own crates and none for dependencies. `test` inherits this; release is unchanged. Backtraces still name file and line for OmniTerm code.
- `pnpm clean:target` keeps each Cargo target folder under 30 GB. `OMNITERM_TARGET_CAP_GB` changes the cap. It runs before `tauri:dev:basic`, `tauri:build`, `build:tauri:nsis`, the pre-push check and the Rust coverage run. A clean-up problem only warns; it never fails the build.
- Only a profile's intermediate folders go (`incremental`, `.fingerprint`, `build`, `deps`). Bundles, installers, and binaries and resources at the profile root stay.
- A folder is skipped when Cargo holds its lock, when a file in it was written in the last 5 minutes, or when an executable in it is open for writing. Folders are renamed to `*.clean-target-trash` before deletion, so Cargo sees each one whole or not at all.
- `cargo-sweep` runs only when installed and the folder has no `ci-*` directory or links. At the profile root it removes only files whose name ends in a 16-digit hash. `--dry-run` reports without removing; an unknown argument removes nothing.

## Release gate

- Pushing to `master` runs **Test Gate**, not a release. Publish only by pushing a version tag or dispatching **Build & Release**. A blank version on dispatch builds without tagging or publishing. Use **Manual Build & Package** for feature-branch artifacts.
- The release resolves the target once, verifies its ancestry and checks the latest `push` run of this repository’s `test-gate.yml` on `master` for that exact SHA. The five required jobs must all succeed, including a step in each that compares the actual checkout with the event SHA. A PR, a manual run, a skipped job or an older green attempt cannot substitute. **Force quality gate** adds a full rerun; it cannot bypass the master gate.
- **Migration:** merge these workflows into `master` first and wait for its push CI. Pre-migration green runs lack checkout verification and cannot qualify, even if rerun against the old workflow. Release a new tested commit instead. Tag pushes use the workflow in the tagged commit; protect version tags and do not tag pre-migration commits, which may still carry the old release logic.
- Poll every 30 seconds, allowing five minutes for indexing and up to 90 minutes total for pending CI. A missing, failed or cancelled run, timeout or unverifiable API response blocks the build. Correct the failure or rerun all jobs of the original master push gate before retrying.
- Build all three native packages from shallow checkouts of that SHA. Cache downloaded Linux packages by runner image and Rust dependencies by target before version stamping. Reduced compression applies only to Actions transport archives, not the distributed files.
- Before publishing, check ancestry and the latest green gate again, then verify the remote tag still peels to the tested commit. Only the publish job can write to the repository. Master is never updated by the release.
- The Linux build also packs every staged plugin with `omniterm-plugin pack` into `<id>-<version>.oiplugin`. The packages are unsigned and attached to the release beside the desktop files.
- `scripts/release-notes.mjs` writes the release page: the tag's changelog section and one download table each for Windows, Linux, macOS and plugins. It has no contributors section, because GitHub adds its own for the accounts a page mentions; the script mentions them once inside the folded changelog.

## Code map

- `.github/workflows/build-release.yml` and `scripts/release-gate.mjs`: bind release eligibility, builds and publication to one SHA.
- `scripts/release-notes.mjs`: release page text and download tables.
- `.github/workflows/test-gate.yml`: checks out the event commit for all five jobs or the pinned commit supplied by the release call.

- `.github/workflows/manual-build.yml`: defines the dispatch defaults, target plan, matrix and artifact upload conditions.
- `scripts/ReleasePackaging.ps1`: assembles the portable layout in `New-PortablePackage`; `-SkipExecutable` omits only the separate EXE.
- `Cargo.toml`: the dev and test debug-info profile.
- `scripts/free-dev-port.mjs`: frees port 5183 of this checkout's own Vite only; `isOwnVite` decides what counts as one.
- `vite.config.ts`: fixes the dev port (5183, `strictPort`).
- `src-tauri/tauri.dev.conf.json`: the dev product name and identifier.
- `.vscode/launch.json`: the debugger entry that runs `pnpm run tauri:dev`.
- `scripts/clean-target.mjs`, `clean-target-scan.mjs` and `clean-target-use.mjs`: the clean-up, its size scan and its in-use checks.
- `scripts/pre-push-check.mjs` and `scripts/run-rust-coverage.mjs`: call the clean-up before they run.
- `scripts/sync-tauri-version.mjs`: defines the version inputs in `VERSION_FILES`.
- `scripts/generate-app-assets.mjs`: produces the ICO used by `src-tauri/tauri.conf.json`.
- `src-tauri/windows/installer-hooks.nsh`: sets only the desktop shortcut checkbox’s initial state.
- `crates/ide-app/src/commands/app.rs`: reads the Tauri version for app information.
- `crates/ide-app/src/commands/window.rs`: reads the Tauri version for About.

## Verification

Run `pnpm version:validate 0.2.3` and `pnpm test:quality`. For the clean-up, run `node --test scripts/__tests__/clean-target*.test.mjs` and `pnpm clean:target --dry-run`. The debug profile was measured once on Windows: `cargo test -p ide-vcs --no-run` wrote 2.70 GiB before and 1.03 GiB after, in fresh target folders. Linux and macOS lock checks are tested with fakes only. For the development start, run `node --test scripts/__tests__/free-dev-port.test.mjs scripts/__tests__/dev-instance-config.test.mjs`; these check the port, the dev script names, the CSP ports and the own-Vite rule with fake listeners, and do not start Vite or Tauri. Checked once by hand on Windows: the dev copy and an installed OmniTerm ran together with separate daemons, and closing the dev copy left the installed one running. On a Bash host, `manual-build-workflow.test.mjs` checks defaults and all 256 checkbox combinations against the planner. `app-assets.test.mjs` checks the generated asset contract, and `nsis-finish.test.mjs` verifies the checkbox configuration without rendering the installer. `release-gate.test.mjs` checks mocked run identity, reruns, failure, timeout and release workflow contracts; it does not publish anything. A rendered Windows installer, startup from a fresh ZIP and any timing improvement require actual platform builds.

## Related documentation

- [Project, appearance and Always Awake controls](../features/workbench-controls.md)

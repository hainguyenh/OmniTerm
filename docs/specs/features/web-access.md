---
schema_version: 1
id: "feature.web-access"
title: "Web Access"
kind: "feature"
status: "verified"
summary: "Use OmniTerm in a browser after signing in."
tags: ["web-access", "browser", "remote", "security", "terminals", "settings"]
source_paths: ["crates/web-access/src/config.rs", "crates/web-access/src/auth.rs", "crates/web-access/src/lockout.rs", "crates/web-access/src/devices.rs", "crates/web-access/src/login.rs", "crates/web-access/src/login_theme.rs", "src-tauri/src/web_access/login_theme.rs", "ui/features/web-access/signInLocked.ts", "crates/web-access/src/tls.rs", "crates/web-access/src/sessions.rs", "crates/web-access/src/http.rs", "crates/web-access/src/socket.rs", "crates/web-access/src/server.rs", "crates/web-access/src/protocol.rs", "crates/app-core/src/builtin_features.rs", "src-tauri/src/web_access/mod.rs", "src-tauri/src/web_access/commands.rs", "src-tauri/src/web_access/table.rs", "src-tauri/src/web_access/terminals.rs", "src-tauri/src/web_access/sizes.rs", "src-tauri/src/web_access/actions.rs", "src-tauri/src/web_access/sessions.rs", "src-tauri/src/web_access/settings.rs", "crates/ide-app/src/web/mod.rs", "crates/ide-app/src/web/invoke.rs", "crates/ide-app/src/web/scope.rs", "crates/ide-app/src/web/documents.rs", "crates/ide-app/src/web/mask.rs", "crates/ide-host/src/ops/doc.rs", "crates/ide-host/src/disk_baseline.rs", "crates/ide-workspace/src/documents.rs", "ui/features/web-access/WebAccessSettings.tsx", "ui/features/web-access/WebAccessForm.tsx", "ui/features/web-access/WebAccessConnections.tsx", "ui/features/web-access/WebAccessAlert.tsx", "ui/features/web-access/webAccessModel.ts", "ui/features/web-access/launchFromWeb.ts", "ui/workbench/web-access/registerWebAccess.ts", "ui/workbench/web-access/WebAccessStatusItem.tsx", "ui/terminal/sizeSharing.ts", "ui/terminal/terminalHandles.ts", "ui/terminal/viewerTerminal.ts", "ui/components/TerminalView.tsx", "ui/web/WebShell.tsx", "ui/web/WebSessions.tsx", "ui/web/WebFiles.tsx", "ui/web/webSearch.ts", "ui/web/WebGit.tsx", "ui/web/gitStore.ts", "ui/web/WebPlugins.tsx", "ui/web/ConnectionBanner.tsx", "ui/web/transport.ts", "ui/web/localCommands.ts", "ui/web/webFeatures.ts", "ui/web/webSaving.ts", "ui/web/webTerminals.ts", "ui/web/useLayoutSize.ts", "tests/web/web.test.mjs", "src-tauri/src/web_access/outside_agents.rs", "src-tauri/src/web_access/backend.rs", "src-tauri/src/external_agents/mod.rs", "src-tauri/src/external_agents/commands.rs", "src-tauri/src/external_agents/mirror.rs", "src-tauri/src/settings.rs", "src-tauri/src/settings_transfer.rs", "src-tauri/src/session_names.rs", "ui/features/web-access/OutsideAgentsSwitch.tsx", "ui/web/SessionRow.tsx", "ui/workbench/sessions/sessionNames.ts"]
related_specs: ["architecture.workspace-storage", "workflow.agent-start", "workflow.chat-paths", "feature.running-elsewhere"]
last_doc_update_at: "2026-12-22T21:27:25Z"
last_verified_at: "2026-12-22T21:27:25Z"
last_verified_code_commit: "1a2194d"
last_source_change_commit: "1a2194d8ff4c2767574484c9f2b07943ad50558f"
last_source_change_at: "2026-12-20T01:49:53+07:00"
source_fingerprint: "sha256:207642fff251f3c711bfeb31369317675bcb1459022e64ce2bce7538e421e4b8"
---

# Web Access

## Purpose and boundaries

Web Access is a built-in feature (`omniterm.web-access`), off by default, that serves OmniTerm to a web browser over HTTP or HTTPS and a WebSocket. It runs inside the desktop app's main window process. Whoever turns it on is responsible for who gets the password, because terminals, chats and files on the host may show personal or company data.

Settings for Web Access live in `web-access.json` and TLS files live in `web-access-tls/` under the app data folder, written with owner-only permissions on Unix and inheriting the user's app data ACL on Windows. They are kept out of the regular app settings file and out of settings exports.

## Observable behavior

### Switching on and settings

Open **Settings > System Settings > Web Access** in OmniTerm's main window. The setup commands (`web_access_status`, `web_access_save`, `web_access_sign_out_all`) are desktop-only and main-window-only.

The same page has the **Let browsers control agents started outside OmniTerm** checkbox. It is off by default and is covered in [Agents outside OmniTerm](#agents-outside-omniterm) below.

- **Credentials first.** The toggle cannot be switched on until a username (1 to 64 characters) and a password (12 to 256 characters) are saved. Leaving the password field blank keeps the existing password hash.
- **Port.** Defaults to `7681`. Leaving the port field blank uses the default. Valid values are `1` to `65535`. Typed changes in the form (username, password, port, network checkbox) are saved automatically when switching Web Access on.
- **Port in use.** If the port is already bound, the server fails to start and the settings page shows an alert advising the user to choose another port and save, or close the program using it and switch Web Access off and on.
- **Status bar indicator.** While the server is running, the desktop status bar shows a Web Access button with the connected device count. Clicking it opens the Web Access settings page.
- **Right sidebar button.** While the feature is on, a remote desktop button under Always Awake opens the same page. It is coloured while the server runs, and a dot shows that a device is connected.

### Loopback versus other devices

- **Loopback only (default).** Listens on the loopback interface over HTTP. This suits a private tunnel on the same machine.
- **Allow other devices on this network.** Listens on all IPv4 interfaces over HTTPS only (TLS 1.2 and 1.3). A self-signed certificate (valid 820 days) is created in `web-access-tls/` and reused across restarts unless missing, unreadable, expiring within a day or missing one of the host's current IPv4 LAN addresses. The settings page lists the URLs with Copy buttons and the certificate's SHA-256 fingerprint so the user can compare it with the browser warning before signing in.

### Sign-in, lockout and sessions

- Sign-in checks the username with constant-time BLAKE3 comparison and the password against a stored Argon2id PHC hash. Unknown usernames still run password verification so timing stays uniform. Up to 2 password hashes run concurrently.
- The sign-in page takes its colours from the desktop's current theme (`src-tauri/src/web_access/login_theme.rs`, `crates/web-access/src/login_theme.rs`). Theme files can be edited by the user, so only plain hex and `rgb()` colours are used; anything else keeps the page's own colour.
- The server refuses password guessing before it checks the password (HTTP 429 with `Retry-After`). Within 15 minutes, 5 wrong attempts for one username from one client lock that pair, and 20 lock the client for every username. The first lock lasts 60 seconds and each further one doubles, up to 1 hour; 15 quiet minutes after a lock reset this. Locks are temporary, so nobody can lock the owner out for good.
- A client is its IP address, or a browser that signed in before, recognised by an `omniterm_device` cookie (30 days, 64 browsers, digest kept in memory). Such a browser has its own limits, so a stranger behind the same tunnel cannot lock it out; the cookie signs nobody in. Clients that never signed in share at most 30 attempts per minute. `X-Forwarded-For` is not trusted.
- A lock shows a warning with the client's address on the desktop, at most one a minute. Restarting the server forgets all locks and known browsers.
- Successful sign-in sets an `HttpOnly`, `SameSite=Strict` cookie (`omniterm_session`, plus `Secure` over HTTPS or when `x-forwarded-proto` is `https`). Sessions live only in memory, keyed by BLAKE3 hash of a 32-byte random token, with a 24-hour idle limit, a 7-day absolute limit and a maximum of 32 concurrent sessions (oldest-used evicted first).
- HTTP answers include a Content Security Policy, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin` and `Cache-Control: no-store` for HTML/API responses. `POST` requests and WebSocket upgrades require a matching `Origin` header.
- **Sign Out All Devices** ends every session immediately and closes open WebSockets with code `4401`. It stays enabled even when no device is currently connected.

### What a browser can do

- **Chats.** Share the desktop project's chats live as editor tabs: subscribe, create, prompt, respond, cancel, fork, archive, unarchive, rename, delete, rewind files, rollback, manage queued messages, list branches read-only (`vcs_branch_info`, `vcs_branches`) and inspect providers and MCP servers (with environments, arguments, headers and URLs masked).
- **Terminals.** List open daemon sessions, attach to them with live output streams and independent flow credit, send input (up to 512 KiB per message) and resize. Ask the desktop to open a new terminal (`web_launch_terminal`) in an open workspace folder or project root with a known agent or Claude profile; the main window validates the folder and profile before launching. Rename a terminal session (`session_rename`); the name is shared with the desktop, and an empty name restores the original. See [Naming terminal sessions](running-elsewhere.md#naming-terminal-sessions).
- **Sessions screen rows.** Each terminal or chat row shows the folder it works in. A terminal row has a **Rename…** button when the browser may use `session_rename`. Chats are renamed with their own command, not `session_rename`.
- **Files and documents.** Browse, search, read, create, copy (without symlinks), rename, delete and restore Local History snapshots inside the open project. Edit and save open documents. Before saving, `DiskBaseline` checks that the file on disk still matches the buffer's base content. If the file changed or was deleted on disk, the save is refused with `outOfSync` and the browser shows a banner above the editor with **Load Disk Version** (`doc_reload`) and **Overwrite Disk Version** (`doc_overwrite`). Both save the replaced text to Local History first.
- **Search.** The **Files** screen finds a file by name (`find_files`) or text in the project's files (`search_start`, up to 300 matches) and opens it at the match. **Expand All** opens every project of the workspace, up to 400 folders; **Collapse All** closes them.
- **Git.** The **Git** screen lists what changed in a repository of the project, opens a file as a diff, commits the ticked files and shows the latest 50 commits of the current branch. New files start unticked. Only a plain commit is accepted: no amend, no skipped hooks, no other author, and only files inside the project (`check_commit` in `invoke.rs`). Push, pull, checkout and rollback stay on the desktop.
- **Agents outside OmniTerm.** Only while `outsideAgentsInBrowser` is on: list agents started in other terminals, open a live view of one, type into it, read a Claude chat and let go of it. The browser reaches only the terminals it opened itself. Details are in [Agents outside OmniTerm](#agents-outside-omniterm).
- **Plugins and built-in features.** List plugins and toggle enabled state (`plugin_set_enabled`, `omni_plugin_set_enabled`). A browser can switch Web Access off, never on.
- **Uploads.** Upload files (`web_upload`) up to 20 MiB (base64-encoded), saved into the desktop's attachment folder under a sanitized name.
- **Appearance and session.** Switch between light and dark themes and sign out.

### What a browser cannot do

- Cannot close, disconnect or change policy of a terminal session.
- Cannot switch Web Access on (only off, from the computer running it).
- Cannot change `outsideAgentsInBrowser`. Only the desktop's own checkbox sets it, and a settings save or an import cannot turn it on.
- Cannot run commands outside the default-deny allowlists: `table::COMMANDS` (20 app commands), `invoke::COMMANDS` (IDE workbench commands) and, only while `outsideAgentsInBrowser` is on, `outside_agents::COMMANDS` (5 outside-agent commands). Everything else returns `forbidden`.
- Cannot access desktop-only settings, credentials, SSH, remote machines/containers, updates, installs, grants, project trust, native file/save dialogs or credential/MCP prompts (`Askpass`, `McpRequest`).
- Cannot reach paths outside the open project folder, linked folders read from the app's private workspace record or the project's chat worktrees. Directory traversal, control characters, alternate data streams and symlinks pointing outside scope are rejected.
- Cannot share a project hosted on another machine or container.

### Terminal size sharing

A terminal session has one grid size shared across the desktop and any attached browsers. Whichever viewer was last focused, clicked or typed in sets the size (`omniterm://session-size`). Other viewers display that grid and scroll locally, reclaiming the size only when focused, clicked or typed in.

### Reconnecting and offline edits

The browser WebSocket reconnects with exponential backoff from 500 ms up to 15 seconds. On a refused upgrade, it checks HTTP `/` to detect sign-out. On tab visibility or browser `online` events, it pings the server (5-second timeout) and replaces dead sockets. Calls made during a reconnect are held up to 15 seconds and sent after re-subscribing. `ConnectionBanner` reports connecting, reconnecting, signed-out, switched-off or missing-project states. If a browser disconnects with unsaved document edits, the desktop retains its document reference in `orphans` until the edits are saved so they are not lost. When a sign-out ends the session while a file still has unsaved edits, for example after OmniTerm restarts, the page stays open with a **Sign In** link so they can be copied first. If the desktop changed project while the browser was away, a notice names the files whose unsent edits were lost.

### Phone, tablet and desktop layout

`WebShell` adapts to window width:

- **Phone (`< 700 px`).** Shows one screen at a time with a bottom navigation bar (**Sessions**, **Work**, **Files**, **Git**, **Plugins**). What is used most sits at the bottom too: editor tabs, new chat and terminal, search and the commit form. Tapping a file in **Files** switches to **Work**. **Work** has one pane: tabs of split panes are gathered in it (`ui/web/onePane.ts`), the split commands are hidden, and a chat's sidebar replaces the conversation while open. The New Agent Task page scrolls as a whole: the agent, profile, model and mode pickers get rows of their own, a previous session shows its title above its details, and a single pane has no accent frame.
- **Tablet (`700–1099 px`) and desktop (`>= 1100 px`).** Show a side navigation rail, a side panel (**Sessions**, **Files** or **Git**) and the editor side by side. The rail has icons only; each button's name is its tooltip and accessible name. Clicking the button of the panel shown folds it away, the rail stays to bring it back (`aria-expanded`), and the browser remembers the choice (`localStorage` key `omniterm.web.sidebar`).
- **Splitting on a tablet or desktop.** **Split Right** sits at the right end of the tab strip of the pane it splits. A pane narrower than 200 px leaves it out to keep room for its tabs; **Tab Actions** still offers it. While the tabs are hidden it floats over the editor instead.

On coarse-pointer devices (touch screens), single-click opens and expands files, and a manual **Save** banner appears above the editor when auto-save is off.

### Agents outside OmniTerm

- **Setting.** `outsideAgentsInBrowser` is off by default. The checkbox sits on the Web Access settings page (`OutsideAgentsSwitch.tsx`). It sends that key alone, so only this switch changes it. A whole-settings save that also carries other keys leaves it as stored (`settings.rs`, `save_settings`). An import keeps it off unless it is already on at this computer, and never turns it on (`settings_transfer.rs`).
- **Refusal.** While the setting is off, each browser call for the five outside-agent commands returns `forbidden` with the message that the feature is off in settings (`external_agents/mod.rs`, `BROWSER_REFUSAL`).
- **Scope.** A browser sees and opens only the mirrors it opened itself. Another browser, or the desktop, cannot use them.
- **Release.** Mirrors opened by a browser end when that browser disconnects (`backend.rs`, `disconnected`). Every save that leaves the setting off ends all browser mirrors (`settings.rs`, `close_browsers`). A mirror that opens after the setting went off is let go at once (`external_agents/commands.rs`, `open`).
- The mirror itself, the agent list and the Claude chat are described in [Agents running elsewhere](running-elsewhere.md).

### Switching off

Switching Web Access off closes the listening port immediately, cancels open WebSockets with code `4403` and clears all sessions. If a browser switches Web Access off, the desktop waits 300 ms so the reply can reach the browser before closing the socket (unless re-enabled on the desktop meanwhile). Stopping or exiting OmniTerm stops the server as well.

## Code map

- `crates/web-access/src/config.rs`, `auth.rs`, `lockout.rs`, `tls.rs`, `sessions.rs`, `http.rs`, `socket.rs`, `server.rs`, `protocol.rs`: HTTP/HTTPS server, Argon2id verification, lockout, self-signed TLS with fingerprint, cookie sessions, origin/CSP headers and WebSocket transport.
- `crates/app-core/src/builtin_features.rs`: defines `omniterm.web-access` (`default_on: false`), sparse `enabledBuiltinFeatures` storage and `keep_opt_ins()` so settings imports never toggle it.
- `src-tauri/src/web_access/mod.rs`, `commands.rs`, `table.rs`, `settings.rs`, `actions.rs`, `sessions.rs`, `terminals.rs`, `sizes.rs`: desktop lifecycle, main-window setup commands, app command allowlist, filtered browser settings, 20 MiB uploads, session listing, daemon attachment and size sharing.
- `crates/ide-app/src/web/mod.rs`, `invoke.rs`, `scope.rs`, `documents.rs`, `mask.rs`: virtual browser window (`web-main-<n>`), IDE command allowlist, project path scope enforcement, orphan unsaved document retention and settings/provider/MCP masking.
- `crates/ide-host/src/ops/doc.rs`, `crates/ide-host/src/disk_baseline.rs`, `crates/ide-workspace/src/documents.rs`: out-of-sync save refusal (`save_unchanged`), `overwrite`, `reload` and Local History snapshots.
- `ui/features/web-access/WebAccessSettings.tsx`, `WebAccessForm.tsx`, `WebAccessConnections.tsx`, `WebAccessAlert.tsx`, `webAccessModel.ts`, `launchFromWeb.ts`: Settings page, validation, certificate fingerprint display, connected device list, Sign Out All Devices and desktop terminal launch handler.
- `ui/workbench/web-access/registerWebAccess.ts`, `WebAccessStatusItem.tsx`: desktop status bar device counter and launch listener registration.
- `ui/terminal/sizeSharing.ts`, `terminalHandles.ts`, `viewerTerminal.ts`, `ui/components/TerminalView.tsx`: shared terminal grid sizing across desktop and browser viewers.
- `src-tauri/src/web_access/outside_agents.rs`: the five outside-agent commands for a browser, refused unless the setting is on; `src-tauri/src/external_agents/mod.rs` holds the setting name and `browser_allowed`.
- `src-tauri/src/session_names.rs`: the stored names of terminal sessions, shared with the browser (`session_rename`).
- `ui/features/web-access/OutsideAgentsSwitch.tsx`: the checkbox that sets `outsideAgentsInBrowser`.
- `ui/workbench/sessions/sessionNames.ts`: the rename dialog used by the desktop tab menu and by the browser.
- `ui/web/SessionRow.tsx`, `WebSessions.tsx`: Sessions screen rows with folder and rename button.
- `ui/web/WebShell.tsx`, `WebSessions.tsx`, `WebFiles.tsx`, `webSearch.ts`, `WebGit.tsx`, `gitStore.ts`, `WebPlugins.tsx`, `ConnectionBanner.tsx`, `transport.ts`, `localCommands.ts`, `webFeatures.ts`, `webSaving.ts`, `webTerminals.ts`, `useLayoutSize.ts`: browser UI shell, layouts, reconnect logic, local Tauri command stubs, conflict banner and terminal tab handling.
- `tests/web/web.test.mjs`: end-to-end browser test suite covering 390 px, 820 px and 1440 px viewports against a demo server. Includes the outside-agent flow in `tests/web/flows/elsewhere.mjs`.

## Verification

Unit tests sit next to the modules in `crates/web-access/src/*_tests.rs`, `src-tauri/src/web_access/*_tests.rs`, `crates/ide-app/src/web/tests.rs`, `ui/web/__tests__/` and `ui/features/web-access/__tests__/`. `tests/web/web.test.mjs` exercises sign-in, chats, terminals, file editing, search, a Git diff and commit, disk conflict resolution (**Load Disk Version** and **Overwrite Disk Version**), plugin switches, reconnect, sign-out, horizontal overflow, touch target sizing, CSP and console errors in a real browser when Edge/Chrome, the demo binary and `dist/` are present. Run it with `pnpm test:web`.

Settings rules for the outside-agent switch are covered by `src-tauri/src/settings_tests.rs` and `src-tauri/src/settings_transfer_tests.rs`. The browser refusal is covered by `agents_outside_omniterm_are_a_browsers_only_while_the_setting_allows_it` in `src-tauri/src/web_access/browser_tests.rs`. The checkbox is covered by `ui/features/web-access/__tests__/OutsideAgentsSwitch.test.tsx`. The mirror and session-name tests are listed in [Agents running elsewhere](running-elsewhere.md).

By hand, check a real phone over HTTPS: the certificate warning and fingerprint, sign-in, a chat message, typing in a terminal and saving a file. Turning on the outside-agent setting and using Take Control from a phone is also a manual check.

## Related documentation

- [Private workspace state](../architecture/workspace-storage.md)
- [Launch an agent](../workflows/agent-start.md)
- [Chat attachments and path links](../workflows/chat-paths.md)
- [Agents running elsewhere](running-elsewhere.md)

## Known limitations

- A browser cannot close a terminal session.
- Git push, pull, checkout and rollback need the desktop or a terminal.
- File uploads (`web_upload`) are capped at 20 MiB.
- Importing app settings never switches Web Access on or off (`keep_opt_ins()`).
- Only one username/password account is supported per installation.
- Sessions are kept only in memory; stopping the server or restarting OmniTerm signs every browser out.
- Projects on another machine or container are not shared with browsers.
- Agents outside OmniTerm can be controlled from a browser only while `outsideAgentsInBrowser` is on. This is not proven on a real phone or with a real agent in this doc's tests.
- Terminals and chats are renamed with different commands (`session_rename`, `agent_rename`). Only a terminal gets its original name back from an empty one.

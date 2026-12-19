# OmniTerm

An offline, multi-window SSH/RDP/local terminal and connection manager.

Built with Tauri (Rust) + React. Native PTY backend, zero credential storage,
detachable multi-window panes, and WebAssembly IDE plugins.

For installation, prerequisites, building, and development workflows, see
[GUIDELINE.md](GUIDELINE.md).

---

## Purpose

Terminal managers commonly either hardcode saved credential storage or embed a full
browser engine for a single pane. OmniTerm takes a different approach:

- **Zero credential storage** -- No password field, vault module, save-password API,
  or credential RPC. SSH and RDP authentication happens in-band at session start
  and is never written to disk.
- **Native PTY backend** -- Rust `portable-pty` / ConPTY with xterm.js rendering.
  No Electron, no browser-engine-per-pane. Only a Tauri webview for the UI shell.
- **Multi-window panes** -- Detach a terminal into its own OS window, re-attach it
  later. The PTY stays owned by Rust; output routing switches internally per-pane.
- **Layout restart** -- OmniTerm saves terminal pane/view-group placement and each pane's latest
  working directory. Closing the app terminates its terminal processes; the next launch recreates
  fresh shells in the saved directories instead of resuming process state or terminal output.
- **Plugin system** -- Sandboxed WebAssembly components (`wasm32-wasip2`) loaded by the IDE
  plugin host. Official plugins live in `plugins/official`; the Rust SDK is in `plugins/sdk`.

---

## AI agent sessions

Open **Sessions > +**, choose a project and use **AI Session** to start an
agent in a terminal or a separate chat. A new task does not stop a running
CLI. To prefer chat, enable **Open new AI agent sessions in chat by default**
under **AI Agents**. Wrapper Chat lists verified local Claude configurations
separately from shortcuts marked **Terminal only**. A shortcut whose script
only sets `CLAUDE_CONFIG_DIR` to a folder in your home before running `claude`
is listed as a configuration. Use **Terminal CLI** for the other shortcuts. A fresh Claude draft lets you choose **Default profile** or
a verified configuration before starting; the account stays bound after Start.

In a multi-project workspace, **+** in a pane opens the project search.
**Ctrl+click** the pane or Sessions **+** to open a shell beside the active
file, in the current terminal folder or in the chat’s working directory.
In chat, **Open Terminal Here** uses that conversation’s folder, including
its worktree, after verifying the local folder. This shortcut does not open
a local shell for a remote pane. **Toggle Sessions Sidebar** shows or hides
the Sessions panel.

In an untouched Claude terminal, **Show Chat** opens a waiting view without
sending a prompt or stopping the terminal. Return to the terminal and send a
message before switching the conversation, or explicitly choose a profile
for a separate draft when the launch folder is an open, trusted project.

In **New Task**, search previous sessions in **Current folder** or **All**
workspace folders. Folder groups collapse, with the first one open. Hover a
session or folder to delete it after confirming. Choose a local branch and enable **Use worktree** to
isolate work. The switch starts off. Selecting a different branch offers a
worktree instead of changing your current checkout.

With **Show usage limits** on, supported agents show 5H and 7D usage at
the bottom right of a new task. A dash means no current reading. Open the
context indicator to compare context usage, free space and cache reuse.
The chat sidebar stacks **Changes** and **Session MCP servers**. Drag the
divider to resize them, or collapse either one to its header. In a Claude
chat the MCP pane lists the servers the session loaded, with their state and
a switch to turn each off or on; Claude Code remembers the choice for the
project. For other agents it compares the session’s server list with the
selected agent’s read-only global configuration, where a server name does
not confirm a connection.

**Send now** steers a supported turn without stopping subagents. Use the
header’s **Suspend** and **Resume** for the session’s local processes.
This does not freeze remote services or detached processes.

Type `@` in a prompt to find a file. Use **Tab** on a folder to explore it,
or **Enter** to attach the selection. In a reply, follow a path to open a file
in an editor or reveal a folder in Explorer. Any local file OmniTerm can read
opens, inside or outside the workspace; network shares are never followed.

In **Settings > Appearance & Behavior > Notifications > AI agents**, choose
**Agent finished** and **Needs your input** separately for chat and AI
terminals. All four are on by default, with sound.

See [Agent session checks](ui/workbench/AGENT_SESSIONS.md) and the
[v0.2.1 implementation map](docs/specs/INDEX.md).

In the **Model & effort settings** menu, choose a level on the effort
slider. A supported live Claude chat may also show **Request Ultracode**.
This asks for workflows on later turns, independent of effort. The switch
reflects what Claude confirmed requesting, not whether a workflow is running.

## Project indexing

When you open a workspace with no indexed projects, choose **Exclusions…**
to review the filters before choosing **Index**. **Not Now** leaves indexing
off. You can also use
**Settings > Code > Analysis > Indexing > Index exclusions** at any time.

The default build template skips Cargo `target` and caches, `node_modules`,
`dist`, root-level `build`, and common framework and Python caches. Use one
glob per row, for example `**/generated` or `/out`. **Add build template**
restores missing defaults without replacing custom patterns. These filters
apply to the project index and normal Find in Files searches, on top of
File Types, Project Structure and ignore rules. They don't change the project
tree, `.gitignore`, or language servers' own project configuration.

Use **Stop Scan** in the status bar or Background Tasks to stop an active
scan without closing the project. Completed work stays available. Choose
**Index Project** to scan again. **Include ignored files** in Find in Files
can explicitly search excluded folders without adding them to the index.

## Git projects

In a workspace with multiple Git repositories, expand **Projects** in the
**Commit** panel to see every repository, its branch and its change count.
Clean projects stay visible with a count of zero. Select a project with
changes to review its files. Each commit targets one repository.

## Markdown preview

Markdown Explorer is bundled and on by default. Markdown Preview and Split
views share the same renderer, with a reading column and **On this page**
outline. Headings jump within the current document. Turn off **Use Markdown
Explorer preview** under **Settings > Languages & Frameworks > Markdown**,
or disable **Markdown Explorer** in **Settings > Plugins**, to use the
standard preview. In either reader, file links open in an editor tab and web
links open in your browser. Offline Mermaid and local images already
handled by the IDE reader still work. The workbench reader shows image
descriptions without fetching their URLs.

## Plugins

OmniTerm plugins are WebAssembly components built against the `wit/` worlds. Official plugins
are in `plugins/official`, built with `bash plugins/build.sh`, and bundled into the app by
`scripts/stage-builtin-plugins.mjs`. See [plugins/README.md](plugins/README.md).

Agent Quota and Always Awake are built into the app and listed as built-in features in the Plugins
dialog, where each can be switched off.

### Always Awake

The Always Awake control is available from the Activity Bar below Files. It supports **Keep awake
always** and **Keep awake when active** modes, with schedules ending today, 24 hours from now, or
next Monday at 08:00 local time. Active-only mode uses LOCAL process-tree activity and conservatively
treats a connected SSH PTY as active; the feature is Windows-first.

Manage plugins via **Settings > Plugins**.

## Themes

Choose **TLR** for the light paper or dark graphite workbench with a subtle grid and warm corner tint.

Built-in themes are JSON files in `src-tauri/builtinThemes/`. User-created themes are stored as JSON
in OmniTerm's application data `themes` folder. Open **Theme Remix** to create, duplicate, and edit
themes, or use its folder button to edit a JSON file externally. Use the reload button after an
external edit; invalid JSON files are ignored by the theme loader.
## Pre-push checks

`master` requires every Test Gate check to pass before a pull request can merge, so a broken push
costs a full CI round trip to find out. A Husky `pre-push` hook runs the same checks locally first
and refuses the push, naming the check that failed and the one command that reproduces it.

```
pnpm check:push          # typecheck, lint + LOC, JS tests, security audit, clippy, cargo test
pnpm check:push --full   # the above plus both coverage jobs and the 85% gate (slow)
```

The hook installs itself via the `prepare` script on `pnpm install`. The coverage jobs are left out
of the default run because Rust coverage needs a nightly toolchain, `cargo-llvm-cov` and minutes of
wall clock; anything skipped is named in the output rather than passed over silently. If `cargo` is
not on PATH the Rust checks are reported as skipped, not as passing.

Hook bypasses hide both the Test Gate and repository identity checks. Do not use one unless the
person responsible for the repository explicitly authorizes that exact push:

```
git push --no-verify
```

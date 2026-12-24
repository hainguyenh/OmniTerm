<p align="center">
  <img src="assets/OmniTerm-Logo-Original.png" alt="OmniTerm logo" width="128" height="128">
</p>

<h1 align="center">OmniTerm</h1>

<p align="center">
  <a href="https://github.com/hainguyenh/OmniTerm/releases"><img src="https://img.shields.io/github/downloads/hainguyenh/OmniTerm/total?label=downloads" alt="Total downloads of all release files"></a>
  <a href="https://github.com/hainguyenh/OmniTerm/releases/latest"><img src="https://img.shields.io/github/v/release/hainguyenh/OmniTerm" alt="Latest release"></a>
</p>

An offline, multi-window SSH, RDP and local terminal and connection manager, with AI agent
sessions built in.

Built with Tauri (Rust) and React. Terminals run on a native PTY backend, panes can leave
the main window, and IDE plugins run as WebAssembly components.

## Why OmniTerm

- **Agents beside your shells.** Run Claude, Codex and Antigravity in a chat or a terminal,
  next to the shells and connections you already use.
- **Take control of agents started elsewhere.** The Agents tab lists agents running in
  another terminal on Windows. **Take Control** opens a live copy of that terminal without
  stopping the agent.
- **Use it from a browser.** Web Access lets a phone, tablet or another computer open the
  chats, terminals and files of your desktop. It is off by default.
- **Native terminals.** Rust `portable-pty` with ConPTY on Windows and xterm.js for
  rendering. There is no browser engine per pane.
- **Secrets stay out of OmniTerm's files.** SSH secrets go to the operating system's
  credential store. The Web Access password is stored only as an Argon2 hash.

## Features

**Agents**

- Start an agent from **Sessions > +**, then **AI Session**, in a chat or a terminal. Starting
  a new task does not stop a running CLI.
- Chats show **Changes** and **Session MCP servers** in the sidebar.
- **Rewind** returns a chat to an earlier message, with or without its files.

**Sessions and panes**

- Detach a pane into its own window and attach it again later.
- Rename a chat or terminal from the desktop or the browser. An empty name gives a
  terminal its original name back.
- The next launch restores pane placement and each pane's last folder, with fresh shells.
- **Always Awake** keeps the computer awake while work runs. It works on Windows only.

**Web Access**

- Off by default. Set a username and password under **Settings > System Settings > Web
  Access**, then switch it on.
- Browsers share the desktop's chats and open terminals, and can edit and save project files.
- Other devices connect over HTTPS. Compare the certificate fingerprint with the one in
  Settings the first time.

**Projects and extensions**

- Index a workspace and set exclusions. See [Project indexing](#project-indexing).
- Git projects show every repository in the **Commit** panel.
- Plugins are WebAssembly components built against the `wit/` worlds. See
  [plugins/README.md](plugins/README.md).

## Install

Download the installer, the portable app or a plugin package from the
[latest release](https://github.com/hainguyenh/OmniTerm/releases/latest).

### Build from source

Prerequisites (Node.js, pnpm, Rust and Git) and the full setup are in
[GUIDELINE.md](GUIDELINE.md).

```bash
corepack enable
pnpm install
```

To build the Windows installer:

```bash
pnpm build:tauri:nsis
```

The installer is written to `target/release/bundle/nsis/`.

## Quick start

```bash
pnpm tauri:dev
```

1. Open **Sessions > +** and choose a project.
2. Start a shell, or use **AI Session** to start an agent.
3. To use OmniTerm from a browser, open **Settings > System Settings > Web Access**, set a
   username and password, and switch it on.

## Security

- **Web Access.** Anyone who signs in can run commands on this computer and can read the
  terminals, chats and files it shows. Share the password only with people you trust.
  Switching Web Access off closes its port and disconnects every device.
- **Agents outside OmniTerm.** Browsers can list and type into these agents only when
  **Let browsers control agents started outside OmniTerm** is on under **Web Access**. It is
  off by default. Taking control works on Windows only, and not for agents running as
  administrator.

## Development

| Command | What it does |
|---|---|
| `pnpm tauri:dev` | Run the app in development mode |
| `pnpm dev:frontend` | Run only the Vite frontend |
| `pnpm test` | JavaScript and TypeScript tests, including the security audit |
| `pnpm test:tauri` | Rust unit tests |
| `pnpm test:quality` | Repository tooling tests |
| `pnpm check:push` | The full pre-push gate |

- Repository map and rules: [AGENTS.md](AGENTS.md).
- Feature specs: [docs/specs/INDEX.md](docs/specs/INDEX.md).
- Agent sessions: [ui/workbench/AGENT_SESSIONS.md](ui/workbench/AGENT_SESSIONS.md).

A Husky `pre-push` hook runs `pnpm check:push` before each push. Skipping it with
`git push --no-verify` is not allowed unless the person responsible for the repository
authorizes that exact push.

## Project indexing

When you open a workspace with no indexed projects, choose **Exclusions…** to review the
filters, then **Index**. You can change them at any time under **Settings > Code > Analysis >
Indexing > Index exclusions**. The defaults skip Cargo `target`, `node_modules`, `dist`,
root-level `build`, and common caches. Use **Stop Scan** to stop a scan without closing the
project.

## License

OmniTerm is licensed under the Apache License 2.0. See [LICENSE](LICENSE).

---
schema_version: 1
id: "feature.running-elsewhere"
title: "Agents running elsewhere"
kind: "feature"
status: "verified"
summary: "Find Claude, Codex and Antigravity agents that run in terminals OmniTerm did not start, show their terminal, type into it, and name terminal sessions. OmniTerm never stops the agent."
tags: ["agents", "console", "take-control", "windows", "mirror", "transcript", "rename", "session-names", "browser"]
source_paths: ["src-tauri/src/external_agents/mod.rs", "src-tauri/src/external_agents/scan.rs", "src-tauri/src/external_agents/scan_tests.rs", "src-tauri/src/external_agents/commands.rs", "src-tauri/src/external_agents/commands_tests.rs", "src-tauri/src/external_agents/mirror.rs", "src-tauri/src/external_agents/mirror_tests.rs", "src-tauri/src/external_agents/console_host.rs", "src-tauri/src/external_agents/console_frame.rs", "src-tauri/src/external_agents/console_frame_tests.rs", "src-tauri/src/external_agents/console_keys.rs", "src-tauri/src/external_agents/console_keys_tests.rs", "src-tauri/src/external_agents/transcript.rs", "src-tauri/src/external_agents/transcript_tests.rs", "src-tauri/src/web_access/outside_agents.rs", "src-tauri/src/settings.rs", "src-tauri/src/session_names.rs", "src-tauri/src/session_names_tests.rs", "src-tauri/tests/console_mirror.rs", "ui/features/outside-agents/RunningElsewhere.tsx", "ui/features/outside-agents/OutsideAgentTab.tsx", "ui/features/outside-agents/MirrorTerminal.tsx", "ui/features/outside-agents/OutsideTranscript.tsx", "ui/features/outside-agents/outsideAgentsAPI.ts", "ui/features/outside-agents/outsideAgentsStore.ts", "ui/features/outside-agents/__tests__/outsideAgents.test.tsx", "ui/features/outside-agents/__tests__/outsideAgentsModel.test.ts", "ui/components/SessionsPanel.tsx", "ui/ide/features/agents/AgentsView.tsx", "ui/web/WebSessions.tsx", "ui/workbench/sessions/sessionNames.ts", "ui/workbench/sessions/sessionTabMenu.ts", "ui/workbench/__tests__/sessionNames.test.ts", "ui/workbench/__tests__/sessionTabMenu.test.ts", "tests/web/flows/elsewhere.mjs"]
related_specs: ["feature.web-access", "workflow.agent-start"]
last_doc_update_at: "2026-12-22T21:27:25Z"
last_verified_at: "2026-12-24T13:58:36Z"
last_verified_code_commit: "91d27d1"
last_source_change_commit: "91d27d1b1a74518bbb02a1a1c58fcc5a3036a606"
last_source_change_at: "2026-12-24T20:58:18+07:00"
source_fingerprint: "sha256:fcd1dbfbb704a80c10a5394196906b70a7aa2000ff3a91b3b9f3338ba2cafeb5"
---

# Agents running elsewhere

## Purpose and boundaries

OmniTerm can find agents that the user started in a terminal OmniTerm did not start, for example a Claude Code run in a plain console window. It lists them, opens a live view of their terminal, and sends typed text to that terminal. It can also show the conversation of a Claude session.

OmniTerm never stops, suspends or restarts such an agent. Closing a view ends only OmniTerm's helper process, not the agent.

Out of scope: starting agents outside OmniTerm, controlling agents that run as administrator or as another user, and taking control on systems other than Windows.

Naming terminal sessions is also described here, because the same Sessions list shows them.

## Observable behavior

### Finding agents

- `scan.rs` reads the process table and keeps agent processes that have a conversation on a screen: Claude (`claude`), Codex and Antigravity (`agy`).
- It leaves out:
  - OmniTerm's own terminal shells and OmniTerm itself.
  - Headless runs: processes started with `--print`, `--output-format`, `--input-format` or `--sdk-url`, or with a subcommand such as `exec`, `app-server`, `mcp-server`, `mcp`, `proto` or `daemon`.
  - Agents started by another agent.
- Each agent is named by its process id and its start time, so a reused process id does not match an old row.
- The folder is the process's working folder, when the system reports it.
- The list is sorted with the newest start first.
- The Sessions list shows these agents below OmniTerm's own sessions under **Running Elsewhere**. Nothing is shown when there are none. The same component is used in the desktop Sessions panel (`SessionsPanel.tsx`), the IDE agents view (`AgentsView.tsx`) and the browser Sessions screen (`WebSessions.tsx`).
- Each row has a **Take Control** button. Nothing is joined before the button is pressed.

### Take Control

- The button opens a tab (`OutsideAgentTab.tsx`). The tab shows the agent's terminal in a **Terminal** view. Claude sessions also have a **Chat** view.
- Before a view opens, OmniTerm checks again that the agent is still the same process. If not, it reports that the agent is no longer running.
- The view runs a helper: this same program started with `--console-mirror <process id> <start time>` (`mirror.rs`, `helper`). The helper is a separate process, because a process can join one console only.
- The helper (`console_host.rs`) joins the agent's console and reads its screen. `console_frame.rs` turns the screen cells into terminal output: whole lines, sent again only when they changed, with colours mapped to the theme. The helper sends each frame to OmniTerm as one line of JSON.
- Typed keys go the other way. OmniTerm sends the text as JSON lines to the helper, and `console_keys.rs` turns each character into console key presses.
- The helper never signals or stops the agent. Closing the tab, or losing the connection, ends the helper only.
- The view shows the agent's columns and rows scaled to fit the tab. It does not resize the agent's terminal.
- A mirror can end for these reasons, each shown to the user:
  - `exited`: the agent has stopped, or the process id now belongs to another process.
  - `elevated`: the agent runs as administrator or as another user, and OmniTerm is refused access.
  - `noConsole`: the agent has no console to join.
  - `unsupported`: the system is not Windows.
  - `closed`: the connection closed. The message says the agent is still running.
- At most 16 mirrors can be open at once. One input message can carry up to 512 KiB.

### Chat view of a Claude session

- For a Claude agent, the tab has a **Chat** view next to the **Terminal** view.
- `transcript.rs` finds the agent's session through the `sessions/<process id>.json` file that Claude keeps in its profile folder. A file older than the process is ignored, because an earlier process may have left it.
- It then reads the conversation from the file Claude writes and returns it in pages.
- Chat replies are typed into the terminal. The chat view says so in its note.
- Permission prompts are answered in the **Terminal** view. The chat view does not answer them.

### Where the feature is available

- The desktop commands (`outside_agents_list`, `outside_agent_attach`, `outside_agent_input`, `outside_agent_detach`, `outside_agent_transcript`) answer only the main window. Other windows get an error (`commands.rs`).
- A browser signed in to Web Access can use the same five commands, but only while the setting `outsideAgentsInBrowser` is on. The setting is off by default. Its rules are in [Web Access](web-access.md#agents-outside-omniterm).
- A browser reaches only the mirrors it opened. The desktop reaches only its own.

### Releasing mirrors

- A mirror ends when its tab is closed (detach).
- A browser's mirrors end when that browser disconnects (`web_access/backend.rs`).
- Every save that leaves `outsideAgentsInBrowser` off ends all browser mirrors (`settings.rs`, `close_browsers`). This includes an import that leaves it off.
- A mirror that opens after the setting was switched off is closed at once and the browser is refused (`commands.rs`, `open`).
- Each mirror's helper is ended when its entry is removed from the list (`mirror.rs`, `Drop`).

## Workflow

1. The Sessions list calls `outside_agents_list`. It scans the process table and returns the agents found.
2. The user presses **Take Control**. OmniTerm checks the process id and start time again. If they still match, it starts a helper and returns a mirror number.
3. The helper sends a `size` frame, then `data` frames with the screen. Each new frame replaces what was shown.
4. Typed text goes to `outside_agent_input` with the mirror number. The helper writes it to the agent's console.
5. The user closes the tab. OmniTerm calls `outside_agent_detach`, which ends the helper. The agent keeps running.
6. If the agent exits, or the helper cannot join, the helper sends an `end` frame with the reason. The tab shows the reason and offers to join again.

## Naming terminal sessions

- A terminal tab can be renamed from its tab menu (**Rename…**, `sessionTabMenu.ts`). A browser does the same with the **Rename…** button on a terminal row. Both open the **Rename Session** dialog (`sessionNames.ts`, `renameSession`).
- The name is saved with the command `session_rename`. The desktop and the browser share it.
- The names are stored in `session-names.json` in the app data folder (`session_names.rs`). The file maps a session id to its name.
- A name is one line of text, at most 120 characters. A session id is at most 256 bytes. Names with control characters are refused.
- The file is written to a `.new` file first and then moved into place, so a crash does not lose every name. A damaged file means no names.
- At most 200 names are kept. When there are more, names of sessions that no longer run are dropped. The session being renamed is always kept.
- An empty name removes the stored name, so the terminal shows its original name again. The dialog says so.
- If the typed name equals the name already shown, nothing is saved.
- Each window follows changes through the `session-names:changed` event.
- Chats are not renamed with `session_rename`. They use their own rename command.

## Code map

- `src-tauri/src/external_agents/scan.rs`: finds agents outside OmniTerm from the process table; `mod.rs` holds the module notes and the browser setting check.
- `src-tauri/src/external_agents/commands.rs`: the desktop commands; they answer only the main window.
- `src-tauri/src/external_agents/mirror.rs`: starts the helper, passes frames and typed input, enforces the mirror limit and releases mirrors.
- `src-tauri/src/external_agents/console_host.rs`: the helper process (`--console-mirror`); joins the agent's console on Windows.
- `src-tauri/src/external_agents/console_frame.rs` and `console_keys.rs`: screen cells to terminal output, and typed text to console key presses.
- `src-tauri/src/external_agents/transcript.rs`: the Claude conversation, read from the file Claude writes.
- `src-tauri/src/web_access/outside_agents.rs`: the browser's five commands, refused unless the setting is on.
- `src-tauri/src/session_names.rs`: stored names of terminal sessions and the `session_rename` command.
- `ui/features/outside-agents/`: the Sessions list rows, the Take Control tab, the terminal view and the chat view.
- `ui/workbench/sessions/sessionNames.ts` and `sessionTabMenu.ts`: the rename dialog and the tab menu item.

## Interfaces and data

- Desktop and browser commands: `outside_agents_list`, `outside_agent_attach`, `outside_agent_input`, `outside_agent_detach`, `outside_agent_transcript` (the browser ones need the setting).
- Commands for names: `session_names` (read) and `session_rename` (write). Both are on the desktop. `session_rename` is also on the browser list.
- Event: `session-names:changed`, carrying the full map of names.
- Stored data: `session-names.json` in the app data folder. Nothing else about agents outside OmniTerm is stored. The agent list and transcript are read live and not kept.

## Verification

Rust unit tests:
- `src-tauri/src/external_agents/scan_tests.rs`: which processes count as agents outside OmniTerm.
- `src-tauri/src/external_agents/mirror_tests.rs`: frames and input pass through until the agent exits. A browser reaches only what it opened. A very large paste is refused. A helper that stops reading does not hold up the others.
- `src-tauri/src/external_agents/commands_tests.rs`: a mirror that opens after the setting was switched off is let go.
- `src-tauri/src/external_agents/console_frame_tests.rs` and `console_keys_tests.rs`: screen cells and key presses.
- `src-tauri/src/external_agents/transcript_tests.rs`: reading a conversation from made-up files.
- `src-tauri/src/session_names_tests.rs`: a name is kept until it is cleared, a damaged file means no names, invalid input is refused, old names are dropped only when there are too many, and a reader never sees a half-written file.

Windows-only integration test:
- `src-tauri/tests/console_mirror.rs` (`#![cfg(windows)]`): starts a command prompt in a test, shows it, types into it, and checks that it keeps running after the mirror closes. It also checks that a process id reused by another process is refused.

UI tests:
- `ui/features/outside-agents/__tests__/outsideAgents.test.tsx`: lists agents and opens one only when asked, shows the terminal, lets go when closed, and says why a mirror ended.
- `ui/features/outside-agents/__tests__/outsideAgentsModel.test.ts`: the view model.
- `ui/workbench/__tests__/sessionNames.test.ts`: names load, follow changes, a slow first read does not undo a change, and a typed name is saved (an empty one too). The dialog stays open on failure.
- `ui/workbench/__tests__/sessionTabMenu.test.ts`: the tab menu items and their registration.

Browser test:
- `tests/web/flows/elsewhere.mjs`, run from `tests/web/web.test.mjs` with `pnpm test:web`. It checks that the list appears, that nothing is joined before **Take Control**, that the terminal shows the expected text, that typed keys arrive, that a chat reply arrives as typed text, and that closing the tab detaches. It uses a demo host, not a real agent.

Not proven automatically:
- A real Claude, Codex or Antigravity agent in a real console. The Rust test uses a command prompt, and the browser test uses the demo host.
- That the scan finds every real agent layout on a user's machine.
- The elevated and other-user refusals on a real elevated process. I did not find a test that starts one.
- Touch typing and scrolling of the mirror on a real phone.
- That a session name survives a real restart of OmniTerm. The tests cover the file logic only.

## Related documentation

- [Web Access](web-access.md): the browser side and the `outsideAgentsInBrowser` setting.
- [Launch an agent](../workflows/agent-start.md): how OmniTerm starts agents itself.

## Known limitations and open questions

- Only Windows can take control. On other systems the view reports that it is unsupported.
- The helper depends on Windows console APIs. Changes in how the console reports its screen may need changes in `console_frame.rs`.
- The transcript reader handles Claude sessions only. For other agent kinds it returns no conversation.
- The helper can join only a console. An agent without one reports `noConsole`.

<!-- BEGIN MANUAL NOTES -->
No manual notes yet.
<!-- END MANUAL NOTES -->

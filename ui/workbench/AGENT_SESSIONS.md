# Agent sessions: behavior and acceptance checks

[OmniTerm #63](https://github.com/hainguyenh/OmniTerm/issues/63) covers both
the native terminal and the chat wrapper. A **terminal** displays an interactive
CLI. A **wrapper** presents the agent's conversation and controls in OmniTerm.
An agent's available commands, tools and usage data can differ between modes.

Use two project folders and two sessions for the checks below. Use fixture agents
for automated checks: no live account, quota spend or network access is required
to simulate tool events, usage reports or command responses.

## Workspace data

Private settings, folder attachments, index scope, connection profiles,
changelists and local run configurations live in application data under
`com.omniterm.app/workspace-state/<folder-key>/metadata.redb`. The key is
derived from the canonical project path. Legacy metadata is read when its
database record is missing. Saving a record does not edit its legacy file.
Private shelves and default Go output also use the app's per-folder area.
An explicit project export or shared run configuration is not a private save:
**Store as project file** can still write a file in the project.

1. Open a clean project with no ignore file, change workspace settings and
   reopen it. Settings should survive without creating `.omniterm/` or
   `.gitignore`. Repeat with an existing ignore file and verify its bytes are
   unchanged. Open a second project with the same folder name in another path:
   the app database must keep the two workspaces separate. Reopen a project
   with legacy metadata and verify it is preserved. Saving a newer value must
   not let the old value overwrite it on the next launch. Simulate a brief
   database lock: opening the store should retry. If storage I/O prevents
   reading the index scope, do not widen or overwrite it. Malformed JSON read
   successfully follows the existing missing-record behavior instead.

## Starting a session

Chat opens an independent task composer for the selected open project.
This differs from handing the same live conversation to another client.
Use the agent dropdown for an explicit mode; the launch default applies to
quick start and empty panes. Antigravity needs a signed-in `agy` installation that supports `agy acp`.
Codex uses its native app-server integration.

In **Settings > Agents > Chat**, **Default transcript view** controls how
much work is expanded. Normal follows the individual choices, Focus folds
work, Thinking expands reasoning and Verbose also expands tool output.
**Fill conversation pane width** removes the default reading-width limit.

2. Set chat as the default and restart OmniTerm. Start a session without a
   mode override, then explicitly choose terminal. The explicit choice must
   work without changing the saved default.
3. Check **Normal**, **Focus**, **Thinking** and **Verbose** with a transcript
   containing messages, tools and reasoning reported by the agent. Verify
   the selected level affects new sessions. Compare the default reading width
   with full pane width in both a narrow and a wide pane.
4. Leave an agent running and start a new chat or terminal from the same
   workspace. Switch back to the first session. It must keep its original
   process and output, without requiring a stop or restart. Leave text or
   attachments in **New Task** and choose a non-default task option. Reopen
   chat for the same agent, profile and folder: the draft and options must survive.
   Launching a different agent, profile or folder should warn instead of moving the
   draft. Finish or clear the draft and retry.
5. For both Antigravity (`agy`) and Codex CLI, start a wrapper, send a prompt,
   inspect the reply and send a follow-up. Check the missing-CLI error path
   separately; no other session should be closed.
6. In a workspace with two folders, open the tab-strip **+**. Check
   Project search has focus, that Escape collapses it first, and that the
   launcher remains scrollable at high zoom. Ctrl+click **+** on a file, a
   local shell and a wrapper worktree. Each should open one terminal in
   the corresponding folder without duplicating a running command.
   In chat, toggle the Sessions sidebar and check **Open Terminal Here**
   follows the selected draft project or the active task’s checkout.
   Open **Sessions > +**. The project picker starts expanded; collapse it
   and verify it stays closed until the popup reopens. Choose an empty
   project and start its first session with **AI Session**. Check the agent
   and mode choices and the independent terminal action. In a scoped
   workspace's **All** view, projects without sessions remain listed with
   muted icons and no empty-state label. Only populated groups have
   accent-colored folder icons. In Wrapper Chat, discovered shortcuts are
   labeled **Terminal only** and are skipped by keyboard selection; a separately
   verified configuration can be chosen before Start. A launcher such as
   `claude-work.cmd` that only sets `CLAUDE_CONFIG_DIR` to a folder in the home
   directory and runs `claude %*` is offered as a selectable configuration
   instead; add any other command to it and it returns to **Terminal only**. With a new Claude
   terminal and no transcript, **Show Chat** opens a waiting tab without
   sending or stopping anything. Return to the same terminal, send a first
   message, and request the chat again.

## Session display

7. With quota tracking enabled, verify that OmniTerm's own status line does
   not appear in the terminal. A user-supplied status line and ordinary
   output, including text resembling a usage report, must remain intact.
8. In chat, check the context donut and quota bars inside the bottom of the
   prompt. Hover each indicator to identify the metric and quota period.
   The context figure measures **used** capacity. Quota warnings are based
   on **remaining** allowance, separately for each reported window.
   With **Show usage limits** enabled, compare two chats from the same
   provider. A report in one task must not change the other task's bars.
   A missing 5H or 7D reading is a dash, never a measured zero.

   | Metric | Boundary checks |
   | --- | --- |
   | Context used | 75% normal; 76% orange |
   | Quota remaining | 20% normal; 19% orange; 10% orange; 9% red |

9. Switch between workspaces. The session label should identify its own
   project folder, not a `ws_…` key or the project most recently selected.
10. Verify that the duplicate terminal button beside the chat duration is
    gone and that the primary terminal action still works.
11. Open a background run reported in a wrapper. Verify command, status and
    available output belong to the selected run in the **Run details** dialog.
    If a run ends with the dialog open, its status should change to **No
    longer running**. Close the dialog without stopping the run. The stop
    action must remain separate from opening details.

## File references and navigation

With indexing off in a trusted project, type `@` and part of a nested
file name. Try a path with spaces, **Tab** into a folder and **Enter** to
attach one file. Change a query rapidly; never select a stale match. Check
that a similarly named file in a different workspace folder stays out.

In a chat reply, open a relative file, an absolute file with a source
position and a directory. Verify a regular editor tab for files and Explorer
selection for folders. Repeat in a worktree. Missing or external files,
escaping links and untrusted projects must not open a target.

## Agent notifications

Enable only **Needs your input** for an AI terminal, and only **Agent
finished** for a wrapper. In an inactive session, check that an approval
prompt and a completed turn each trigger their own alert once. Canceling a
turn, an initial prompt or a quiet shell should never report completion.
Verify that reopening Settings retains all four choices. No terminal output,
prompt text or chat titles should appear in these alerts.

## Wrapper controls

Open **Sessions from other apps** in **New Agent Task** or the docked
**Agent sessions** picker. Search by provider, Desktop or CLI, title, or
recorded folder. Check that older search matches can appear even when the
recent list fills up, and that Codex editor sessions with an unspecified
origin carry no Desktop label. Import a local Claude Code or Codex session
and confirm its transcript appears in chat. Sessions are grouped by the
folder they ran in, the open project first.

Only the default places are read (the account's `CLAUDE_CONFIG_DIR` or
`~/.claude`, named chat profiles, `CODEX_HOME` or `~/.codex`). To read another
Claude Code or Codex folder, use **Add folder…** under the list, pick the
folder and choose Claude Code or Codex. Check that a folder without
`projects` (Claude Code) or `sessions` (Codex) shows an error and is not saved,
that **Remove** drops a folder and refreshes the list, and that a folder
deleted later is flagged rather than scanned. Importing from a store folder
(an added one or a terminal pane's profile) runs the chat under that folder.

With Antigravity installed, check that both the default App and CLI stores
appear. **Copy resume command** gets the command for a CLI session. For a
Desktop session, use **Copy session ID** to find it in Antigravity CLI's
**Other** tab under `/resume`, then confirm the import there.

12. Use **Toggle Chat Sidebar** in the top-right editor actions to open
    the changed-files pane and inspect Model Context Protocol (MCP) servers
    supplied to the current session. Distinguish unknown configuration from an empty list. A name
    does not prove connection health. Agents without session MCP options
    should say so. Supported changes affect only the current session and
    may apply on resume. Check that they do not become another session's
    defaults and that a failed change is not displayed as successful.
    In **Agent global config**, check a disabled server and a name shared
    with the session. Confirm a shared name appears once. Reopen the sidebar
    after a configuration change. Verify only names and disabled flags appear,
    that there is no global edit action and that an invalid configuration
    never exposes parser details or values from the file.
    Drag the line between **Changes** and **Session MCP servers** to resize
    them, and use each pane's chevron to collapse it to its header or expand
    it. Collapsing the only open pane reopens the other. Reopen the sidebar and
    check the sizes are kept. In a running Claude Code chat, the MCP pane lists
    the servers the session loaded with their state and a switch for each.
    Turn one off and on: the change applies at once, and Claude Code remembers
    it for the project, as its own `/mcp` menu does. A server that fails to
    connect shows an error and its reported state. No server's command, URL,
    headers or environment appears.
13. Open the context indicator. Compare used and total tokens and any
    category breakdown against the agent's report. Repeat with partial data:
    an unavailable value is not a measured zero. With a 1M model ceiling and
    a 400K effective auto-compact window, verify the meter uses the 400K
    budget and distinguishes a reported trigger, deferred tools and reserved
    space. Disable auto-compaction and verify a matching report restores the
    model ceiling. A missing category must not be invented. Compare **Of used**
    and **Of window**. Verify cached input is not counted twice, retained
    free space excludes the reserve, and transcript activity counts contain
    no prompt text or file names.
14. In the non-docked layout, drag the divider for the changes/files sidebar
    in both directions. Check the arrow keys with the divider focused.
    Confirm the file list and conversation stay usable after resizing.
15. At exactly 80% context use, the compact action stays hidden. Above 80%,
    a supporting agent offers **Compact** above the prompt. OmniTerm uses
    the advertised `/compact` or `/compress` command, not a matching custom
    skill. OpenCode and native Codex also expose the built-in `/compact`. Crossing the
    threshold alone sends nothing. Clicking once should request compaction
    once in that session using that agent's command. Test an unsupported
    agent and missing usage data as well; neither should offer the action.


## Session holds and subagents

16. With a turn in progress and a second prompt waiting, use the **Suspend**
    icon at the top right of the chat header. Verify its tooltip and label.
    Confirm that this session’s local launcher and its children stop advancing,
    another session keeps working, and **Resume** continues the same turn.
    Windows uses a private job and Unix uses the launcher’s process group.
    Remote services and detached work outside these boundaries are not suspended.
    If active work cannot be isolated, expect an error rather than cancellation
    or a false success. Check that new sends, **Send now**, edits that would
    rerun a turn and queue advancement are blocked while suspended. The
    transcript and queued prompts must survive.

    Separately, simulate a usage-limit rejection or an exhausted, unexpired
    window for the active model. This automatically holds future dispatches;
    it need not interrupt a turn already in progress. Native Claude and
    native Codex provide window telemetry; an agent without live quota
    telemetry cannot be held in advance on the basis of a usage display
    alone. Check these cases:

    | Provider report | Expected behavior |
    | --- | --- |
    | Old window, another model's limit or no reading | No new automatic hold |
    | Exhausted with a known reset | No resume before the reset; no automatic resend at reset |
    | Exhausted live window with no reset | Wait for a fresh reading for that same window |
    | Rejection without a current window or reset | Explicit retry, never silent replay |

    **Resume** releases held work in queue order after the active turn ends.
    It does not replay a rejected prompt. If a quota report arrives during a
    manual freeze, first resume local processes; the quota hold remains.
    A repeat rejection suspends dispatch again.

17. Open a subagent transcript from chat and from the terminal. Check
    formatted messages and tool activity. **Enable chat** starts off for
    each child. For a running native Codex child with steering support,
    enable chat and send a message. Only that child should receive it.
    Terminal-only transcripts have no live control channel. They and other
    unsupported targets must remain read-only, with no parent fallback.
18. Check child process rows against agent events, including a Claude task
    start without an earlier tool call and a nested Codex child. Verify
    activity, elapsed time and status. Stop an identified, cancellable live
    Claude or Codex child. Its parent and siblings should remain active.
    Stale IDs, completed tasks and unsupported transports must never cause
    a signal to be sent to the parent or a guessed process.
19. Verify centered **Yes** / **No** confirmation for supported process
    stops, disconnects and actions that interrupt an active turn. Exercise
    **Stop Current Process**, an embedded terminal interrupt, a busy chat
    suspension and an active child stop.
    **No** is focused by default. **No** or **Escape** must leave the target
    running. **Yes** must affect only the selected target. A repeated
    shortcut must not queue dialogs or approve a different target.

    **Send now** on a queued message must not ask to stop anything. Verify
    the agent accepts a steer without stopping subagents (Claude waits for a
    safe tool boundary; Codex targets the current turn ID). Unsupported or
    rejected messages stay queued. If delivery is unconfirmed, check that
    the item stays visible and never replays automatically, even after Resume.
    Remove it if received, or send it explicitly after checking.

    In the main terminal, check Ctrl+C with an active process, a remote
    session, a linked agent and unknown process state. Copying a selection
    and Ctrl+C in a known idle local shell should not prompt. On Enter in
    the normal terminal buffer, try a recognized complete command such as
    `exit`, `kill 123` or `docker stop example` at a recognizable prompt.
    The command is submitted only if confirmed and the line and terminal
    session have not changed. This is not a shell filter: arbitrary pasted
    scripts, aliases and noninteractive commands are outside its scope.

    Reconnect a terminal while its tab's interrupt confirmation is open.
    **Yes** on that old dialog must not interrupt the replacement connection.
    A failed native interrupt must not send a second Ctrl+C. Run/Debug tab
    close can use its own configurable termination dialog.

## Workspace checks

20. Open a trusted workspace with no indexed projects. From **Exclusions…**, remove
    a default pattern, add a custom one, then use **Add build template**.
    Verify both patterns are present.
    Index a project with `build.rs`, `src/build/tool.ts`, `target/debug/` and
    `web/node_modules/`. Normal search should find the two source files but
    skip the generated folders. **Include ignored files** should find matches
    there without adding them to the index.
21. On a large project, use **Stop Scan** during indexing. Repeat from
    **Background Tasks**. Completed results should remain available, the
    project should stay open and **Index Project** should start a new scan.
22. With two repositories in the workspace, change one file in each. Expand
    **Projects** in the **Commit** panel and select one repository. Make it
    clean and check that its row stays visible with a zero count, its radio
    button is disabled and the file selection does not follow the switch to
    the other repository. Make both clean: both rows should remain visible
    with no commit target. Switch workspaces and verify the old rows disappear.

## Profile and New Task checks

23. Select a discovered native Claude profile before starting. A terminal-only
    alias must not appear as a chat profile. Resume and fork the task. Verify
    the selected configuration is preserved. Remove or rebind the profile
    before starting or resuming; do not silently fall back to the default or
    accept an old picker choice. This tests directory identity, not sign-in.
24. Search previous sessions below the prompt. Compare **Current folder** and
    **All** with two same-named folders in the workspace. Search by name,
    provider and path. Check **Recent** after reopening a session and **Name**
    with ties. A named configuration must not inherit another configuration's
    results. **Include unverified sessions** starts off and is available only
    on the default view when such sessions exist.
25. In a Git project, **Use worktree** starts off. Choose a different local
    branch. Cancel the prompt, then retry and accept. Verify the current
    checkout has not changed. Only **Start** should create the worktree.
    Check an unavailable base and a non-Git project separately.
26. In a new Claude or Codex task with **Show usage limits** on, check the
    bottom-right 5H and 7D rings against the latest matching wrapper report.
    Hover for usage and a reset when available. Try an expired window, an
    unknown profile and a reused name with a different configuration. No
    other configuration's readings should appear. Disable the setting and
    verify the rings disappear.
27. Check Start, Send and Queue labels with different agents, including
    Claude's return arrow. Verify the Auto and project-filter icons are
    unfilled, selectable theme rows have a pointer and the wider Always
    Awake panel fits a narrow window.

See the [implementation map and automated checks](../../docs/specs/INDEX.md).

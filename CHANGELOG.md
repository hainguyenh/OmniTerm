# Changelog

## [v0.2.3] — 2026-12-24

### Added
- **Queued messages**: Reorder waiting messages by dragging them anywhere except on their buttons, with the ↑ and ↓ keys, or with **Move up** and **Move down**. **Merge into previous** joins a message to the one before it. A message being sent cannot be moved or merged.
- **Argument hints**: A skill command that takes arguments shows its hint as faint text after the command. Press Tab to fill it in, or Escape to hide it. The hint is never sent.
- **Rewind search**: The rewind list shows the newest messages first, with send times. For turns that edited files it shows the lines added and removed, and you can type to search messages and attachment names.
- **Web Access sign-in by QR code**: Each address on your network has a QR code button; allow other devices on this network first. Scan the code with another device, then type the six-digit code that device shows into OmniTerm and press **Confirm**. Nothing is approved from the browser.
- **Web Access sound**: A browser plays a short sound when an agent finishes, without asking for notification permission. Turn it on or off with the speaker button in the **Sessions** toolbar; each browser remembers its own choice.
- **Clear All Notifications**: Right-click the **Notifications** button in the tool-window strip to clear the list and the balloons.
- **Freeze report**: OmniTerm notes on this computer when its window stops responding for more than 200 ms and which part of the app was busy. Open Find Action and choose **Copy Freeze Report** or **Clear Freeze Report**. It never holds chat or terminal text, and nothing is sent.
- **Plugin packages**: Each release page now offers the official plugins as separate downloads. Install one from **Settings → Plugins** with **Install Plugin from Package File…**.
- **Quota as used or remaining**: Agent Quota can show how much is used or how much is left, in the lines above terminals, the **Agent quota** panel, the tab strip rings and the status bar. Choose it under **Quota lines** in the Agent Quota settings. Limits still count used quota.
- **Muted quota colors**: A second color set for quota shows white-grey under 80% used, dark orange from 80% and dark red from 90%.
- **Idle chats**: Choose how long a chat stays idle before its agent is stopped, 5 minutes or more, or turn this off, under **Settings → Agents → Chat → Idle chats**. Your next message starts the agent again with the conversation intact.

### Changed
- **Web Access window**: Web Access has its own window, opened from the **Web Access** button in the status bar, the button on the right sidebar, or an old link to its former Settings page. The window is compact, with icon-only QR code and Copy buttons for each address.
- **Web Access layout**: On a tablet or desktop, the side rail shows icons only and the side panel can be hidden; the browser remembers the choice.
- **Web Access sessions**: Browsers list only the agent chats and terminals that the desktop has open. A chat or terminal that a browser starts opens in the desktop as a background tab, without taking the pane in use or the keyboard.
- **Split Right**: On a tablet or desktop it sits at the right end of the tab strip. It is left out in panes narrower than 200 px, and the tab actions menu still offers it.
- **Session + button**: In a workspace with several folders, the **+** button opens the project picker with the project of the focused pane selected.
- **Chat cost and time**: The session cost and the time spent on the task now sit at the top right inside the chat box, and step aside when your text reaches them. The **Session cost** and **Time spent on the task** settings turn them on or off.
- **Usage limits in chat**: With **Show usage limits** on, one small ring for the 5-hour and 7-day limits replaces the separate ones. Click it to see every limit with its reset time. The context window details show them too, also on a phone.
- **Run details**: The details of a background run now show how long it has been running, and its command and output have copy buttons.
- **Chat header**: The agent's logo stands in for its name, and an icon after the chat's name shows whether it works in the local checkout or a worktree. A Claude chat with a profile shows the profile. A name you give a chat stays, also as its tab title, and the agent's own titles no longer replace it. An empty name restores the original title.
- **Agent notices**: A notice names the agent, its Claude profile when that is not the default, and the folder it works in.
- **Subagents at work**: Each row above the message box now names the agent (Claude, Codex and so on), then the subagent, its model and its effort when the agent reports them. A `cd` into the chat's own folder is left out, and folders inside it show as `./folder`.
- **Git settings**: The six version control pages are now one **Git** page. Old links and searches still open it.
- **Show IDE settings**: The Editor, Code and Run groups are now hidden until you turn on this switch below the settings list. Their values are kept, and search still finds them.
- **Settings look**: Settings pages use the app's theme colours, so the Accent setting applies. Each page has one shared layout, and its **Reset** button appears only when it has unsaved changes.
- **Development copy**: Running the development copy from VS Code uses port 5183 and no longer stops other projects' dev servers, so it can run beside an installed OmniTerm.
- **Agent quota panel**: Each profile has its name and percentage on one line with a full-width bar below, so long names fit in a narrow panel.

### Fixed
- **Working state**: A chat stays working while sub-agents or background tools run, and its finished notice waits until they end.
- **Long chats**: While an agent writes, only the reply being written is drawn again, so a long chat stays smooth. The moving header picture, usage lines and progress bar use less processor time.
- **Chat box on a phone**: The context and usage buttons sit beside the **@** button instead of on a row of their own.
- **Branch in the status and title bar**: In a workspace with several projects, both now follow the focused chat, as they already did for files and terminals.
- **Agent quota panel**: The usage bars are visible again, and an active chat is named by its title instead of a long id.
- **Idle chats**: The agent of an idle chat is no longer stopped while a command it left running after its reply is still going.
- **Shortcuts in right-click menus**: On Windows and Linux, Copy, Cut and Paste show Ctrl instead of Meta or the macOS symbol. **Quote** in a chat now shows its shortcut.

## [v0.2.2] — 2026-12-23

### Added
- **Web Access**: Use OmniTerm in a browser on this computer, or on a phone, tablet or another computer. It is a built-in feature, off by default: set a username and password under **Settings → System Settings → Web Access**, choose a port or keep 7681, then switch it on. While it is on, a button on the right sidebar opens its settings. Anyone who signs in can use the terminals, chats and files on this computer, so share the password with care.
  - **Chats and terminals**: A chat is shared live with the desktop, and a permission answered in one clears in the other. Open the desktop's terminals beside each other, type in them with a key bar on touch screens, or ask the desktop to start a new one. Closing a tab in the browser leaves the terminal running.
  - **Files and plugins**: Browse, edit and save the open project's files. When a file changed on disk in the meantime, choose **Load Disk Version** or **Overwrite Disk Version**; the replaced text stays in Local History. If the session ends while edits may be unsaved, the page stays open so you can copy them. Plugins can be switched on and off.
  - **Search and Git**: Find a file by name or text in files, and expand or collapse all folders. The Git screen shows what changed, opens a diff, commits the files you tick and lists the latest commits.
  - **Phone and tablet**: Screens, fields and buttons are laid out for a finger, with tabs, search, the main buttons and a bar of icons at the bottom where the thumb is. A phone shows one pane: tabs of split panes come together, and a chat's sidebar opens in place of the conversation. The sign-in page uses the theme OmniTerm has on the desktop.
  - **Security**: Other devices connect over HTTPS only, with a self-signed certificate whose fingerprint Settings shows. The password is stored as a one-way hash, repeated wrong passwords lock that device out for one minute and then longer each time, up to an hour, and the desktop tells you, and a browser may only run the commands on a fixed list. Switching the feature off closes the port and disconnects every device.
- **Running elsewhere**: The Agents tab and the browser's Sessions list show Claude, Codex and Antigravity agents that OmniTerm did not start. **Take Control** opens a live copy of the agent's terminal without stopping the agent. Claude agents also get a chat view; permission prompts are answered in the terminal view. Windows only, and not for agents running as administrator.
- **Outside agents in Web Access**: Off by default. Turn on **Let browsers control agents started outside OmniTerm** under **Settings → System Settings → Web Access** to let a signed-in browser list them and type into their terminals. While it is on, whoever signs in can read and type into those terminals.
- **Rename sessions**: Rename a chat or terminal from the desktop or the browser. An empty name gives a terminal its original name back.
- **Rewind**: Return a chat to an earlier message. Choose **Conversation & Files** to restore the files the agent changed as well, or **Conversation Only**.
- **Before the first message**: The New Task screen lists `/` commands and skills for the selected project and Claude profile, and lets you set the effort.
- **Quote in chat**: Select text in a chat and press Ctrl+Q to quote it in your message.
- **Suggested prompts**: Show Claude's suggested next prompt as faint text and press Tab to accept it. Off by default in Settings.
- **System notifications**: Send notices to the operating system instead of in-app balloons under **Settings → Notifications**. Off by default. On Windows this needs an installed copy; a portable copy explains why the setting is locked.
- **Unread badge**: The taskbar, dock or launcher icon shows the number of unread notifications, up to 9+.
- **Attach any file**: The attach button in chat takes every file type, not only images, and has a matching icon and size.

### Changed
- **Always Awake**: The dialog looks and behaves like Settings, without a blurred background. It starts with an **Always awake** switch and an **Allow screen sleep** switch (on by default, so the screen may now turn off). A switch at the bottom left turns everything off and keeps the configuration, and nothing applies until you save. The active mode now also counts working chats and has no end time; only **Always during schedule** uses the schedule.
- **Settings**: Search and **Show advanced settings** moved from above the page list to the footer, beside new buttons that expand or collapse all groups. Built-in features have their own icons, and the keyboard shortcut pages use the app's own buttons and switches.
- **Sessions panel**: Open chats are listed beside terminal sessions and count in the badge. A chat shown in a terminal pane has one row.
- **Chat header**: New Session and Rewind share one row with the other session controls. New Session starts in the current chat's folder.
- **Working state**: Chats show as working while the agent works on its own, also after a quota hold, suspend or resume. Working and idle chats look different.
- **Tooltips**: OmniTerm's own tooltip replaces the system's title bubble everywhere. Long text wraps.
- **Session rows**: Each session row shows its folder.
- **New Task**: The project list is searchable, on desktop and phone.

### Fixed
- **Plugins**: A built-in feature that cannot be switched on says why. Web Access without a username and password leads to its settings page.
- **Dialogs**: The confirm button is red only for a warning; otherwise it has the primary color.
- Scrolling up in a reopened chat loads its older messages, up to the first one.
- Backspace in a `/` command edits it one letter at a time.
- The chat composer fits phone screens better.

## [v0.2.1] — 2026-12-16

### Added
- **Session shortcuts**: Find a project first in the redesigned launcher. Ctrl+click **+** to open a terminal in the focused pane’s folder. Chat adds **Toggle Sessions Sidebar** and **Open Terminal Here** for the verified local draft project or current checkout.
- **Project indexing controls**: Review or customize build exclusions before indexing. The default template skips Cargo output, `node_modules` and common generated folders in the index and normal project searches. Use **Stop Scan** to keep completed results and **Index Project** to finish later.
- **AI Session**: Choose a terminal or a separate chat without stopping the current session. Select a native Claude configuration before starting chat. Chat supports native Codex and Antigravity through its ACP-enabled CLI. Settings let you choose the default launch mode, transcript detail and conversation width.
- **Create Claude profile**: In a new local Claude chat, choose **Chat profile → Create Claude profile…**. Start empty or copy selected preferences from a named profile. Sign in separately, then use the new profile without sending your draft. Credentials, history, hooks and permissions are never copied.
- **New Task**: Search previous sessions by folder, sort by recent activity or name with icon controls, and choose a local branch. **Use worktree** is off by default; choosing a different branch offers an isolated worktree instead of switching the current checkout.
- **Context and session controls**: Click the context indicator for the reported breakdown and effective context budget, including a supported Claude auto-compact window. The composer offers **Compact** above 80% usage when the agent supports it. Compare category shares, cache reuse, free space and transcript counts where available. The MCP panel shows the selected agent’s read-only global server list alongside session controls. Names do not indicate connection health.
- **Claude Ultracode**: Request workflows from the next turn in a supported Claude chat without changing the effort level or saving a global preference.
- **Agent notifications**: Choose completion and input alerts separately for chat and AI terminals. Both are on by default, with sound.
- **Chat files**: Type `@` to find files or browse folders even before indexing. Follow a file path in a reply to open an editor tab, or select a folder path to reveal it in Explorer. Any local file OmniTerm can read opens, including ones outside the chat's folder and the open workspace; network shares stay blocked.
- **Claude launcher profiles**: A launcher script that only selects a Claude configuration folder (`CLAUDE_CONFIG_DIR`), such as `claude-work`, is now a chat profile you can select instead of **Terminal only**.
- **Previous sessions**: A profile's history lists the sessions it ran in a terminal, tagged **Terminal**, and opens one as a chat under the same account. **All** includes any folder, search reaches older sessions, and each folder group collapses, with the first open. Delete a session or a whole folder after confirming; deleting a terminal session removes its transcript from the agent's history. Add extra session folders to read under **Sessions from other apps**.
- **Chat sidebar**: Resize the Changes and Session MCP servers panes, or collapse either one to its header. In a Claude chat, the MCP pane lists the servers the session loaded, with their state and a switch to turn each on or off. Claude Code remembers the choice for the project. Notes sit behind an info button, and the list text can be selected and copied.
- **Vietnamese**: Choose Tiếng Việt as the interface language.
- **Run and child-agent inspection**: Resize the changes sidebar, open a run for its reported command and output, and read formatted child-agent transcripts. Live native Codex children support opt-in messaging; supported live Claude and Codex children can be stopped without stopping the parent.

### Changed
- **TLR**: Restore the fine grid and warm paper styling from v0.1.15 in light and dark mode without changing terminal colors.
- **Sessions and appearance**: Open the project picker expanded and keep empty project folders visible in the workspace’s All sessions view without an empty-state label. Accent populated folders. Project and Auto icons have transparent interiors, theme rows show a pointer, and the Always Awake dialog is 20% wider where space allows.
- **Chat actions**: Send buttons reflect the agent. Suspend and resume are in the session header. New Claude and Codex tasks show compact, profile-matched 5H and 7D rings with labels alongside them when enabled. Missing readings show a dash rather than zero.
- **Manual builds**: Default to the Windows installer and portable ZIP. Select the Windows installer, portable EXE or portable ZIP independently, and choose AppImage or DEB on Linux. Each selected platform builds once. Portable-only Windows builds skip installer packaging.
- **Model and effort**: Drag the slider, click a level or use the arrow keys to choose an effort supported by the current agent. Dragging applies one change on release. The image picker now says **Attach external file**.
- **Build & Release**: Wait for all five jobs in the exact master push Test Gate to confirm their checkout, then recheck CI and tag identity before publishing. Pinned actions, shallow build checkouts and target-specific caches reduce repeat setup without changing release packages.
- **Windows installer**: The NSIS setup and uninstall executables now use the OmniTerm app icon. On the interactive finish screen, **Create desktop shortcut** is unchecked by default.
- **Git projects**: In a multi-repository workspace, the Commit panel lists every Git project, including clean ones with a count of zero. Only projects with changes are selectable in that list.
- **Private workspace storage**: OmniTerm saves private workspace metadata in its app database instead of creating project-local `.omniterm` metadata or editing the project's ignore file. Legacy metadata remains readable and untouched.
- **Claude Auto mode**: New and reopened Claude wrapper chats start in Auto when the model supports it. The mode picker preselects **Auto**, and an unset choice is named after its agent, such as **Codex default**.
- **Claude theme**: The built-in Claude theme uses a sans-serif interface font (Inter, falling back to Segoe UI) instead of Cormorant Garamond, which was hard to read at small sizes.
- **Chat profile menu**: Profiles, **Create Claude profile…** and terminal shortcuts have icons, and the Create Claude profile dialog has roomier spacing.
- **Chat quota and suspension**: Active chats use their own quota and context readings. Supported Claude sessions can recover missing plan windows after a successful turn. OmniTerm's quota bridges no longer add their own status text to terminal output. A reported exhaustion can hold new chat turns; manual suspension pauses owned local processes without canceling the turn. Detached and remote services are outside that boundary. **Send now** steers a supported running turn without stopping subagents; unsupported or rejected sends stay queued.

### Fixed
- Keep the Claude profile chooser visible before Start and label shell shortcuts **Terminal only** in Wrapper Chat. On a terminal without a transcript, Show Chat now opens a waiting view without interrupting the terminal. Before Start, the composer shows model and mode controls, eligible history, and a current matching wrapper quota reading where available. Uninstalled agents remain visible but disabled. Active 5H and 7D bars use the app tooltip.
- Show the packaged OmniTerm version in About and app information instead of the embedded IDE version.
- Keep unsent New Task drafts and their options when reopening chat for the same agent, profile and folder. Block launches that would redirect a draft. Ask before moving a populated draft to a different profile.
- Ignore stale terminal interrupt confirmations after reconnecting and avoid sending a second Ctrl+C if a native interrupt fails.
- Retry brief workspace database locks. A storage I/O error reading the saved index scope no longer expands indexing to all projects.
- Hide Claude Code `/usage` probe transcripts from other tools, which flooded **Sessions from other apps** and left it empty, and show a loading spinner while sessions load.
- Clicking a link in a file’s Markdown preview no longer reloads OmniTerm. File links open in an editor tab, web links open in the browser and heading links scroll the preview.
- Show project folder names instead of internal workspace IDs, remove the duplicate terminal button, and recover missing child rows from supported Claude and Codex activity reports.

## [v0.2.0] — 2026-12-10

### Added
- **TLR theme restored**: The graphite-and-paper `terminal-paper` theme is a built-in again, offered in dark and light, with a scroll icon in the appearance menu.
- **New terminal in the next pane**: `Ctrl+Alt+N` opens a new terminal in the next pane, and each pane title has a button for the same action.
- **Agent Quota on/off switch**: Turn the Agent Quota feature off and on from its settings.
- **Richer status bar and pane footer**: Shows the active model and effort, plus sub-agent, context and cache details; Claude pane footers also show a sub-agents button to inspect running sub-agents and their live transcripts, and compact `5H`/`7D` quota labels that hide bar tracks in narrow panes.
- **Chat view for Claude Code panes**: A pane running Claude Code can switch to a chat view of the same session and back to its terminal, under the same Claude profile; switching back to chat reloads any turns the CLI added meanwhile, and imported sessions load their history right away.
- **Shared quota guardrails per profile**: Guardrails set in one pane apply to every pane running the same agent profile, and they persist across restarts.
- **Pick a folder for a new pane**: In a multi-folder workspace, the pane `+` button and Sessions quick-start popup offer a searchable project picker to choose which folder to open in.
- **Ctrl+scroll zoom**: `Ctrl`+mouse wheel zooms the focused terminal pane.
- **VS Code launch profiles in the Run tab**: A searchable list of every runnable `.vscode/launch.json` configuration in the workspace's projects, grouped by project; choosing one runs it (resolving `.env` files against each profile's project folder). Hidden when there are none.
- **All columns / All rows layouts**: Two pane layouts that keep every pane you made (by dragging tabs to an edge) and line them all up side by side or stacked.
- **Video and audio player**: Video (`.mp4`, `.webm`, `.mov`, …) and audio (`.mp3`, `.wav`, `.flac`, …) files open in a player tab instead of the hex view; images and GIFs keep the image viewer.
- **Resizable Commit panel**: The Projects list, the changes list and the commit message area can be resized, and the sizes are remembered.
- **IDE workbench**: A built-in IDE workbench (editor, tool windows, Problems, search, Git, run and debug) sits beside the terminal panes, with a footer Git widget, Connections and Sticky Notes tool windows, and web page preview. `Ctrl`+wheel zooms the editor pane or terminal under the pointer instead of the whole app.
- **Project-scoped indexing and native file drop**: The IDE index covers only the active projects, each folder outside the project keeps its own index store shared across workspaces, and files dropped from the OS open in the editor.
- **Clean Up tool window**: One place for the clean-ups. Sessions and Temp open their dialogs; Rust lists Cargo build folders and deletes their incremental caches or the whole `target`; Worktrees lists linked Git worktrees with uncommitted changes, remote state, merge state, idle time and size, suggests which are safe to remove, prunes missing ones and deletes merged branches; Test Data removes the `com.omniterm.tests.*` folders test runs leave in app data. Removals accept only what the last scan found, and discarding uncommitted changes needs its own confirmation.
- **Clean Temp Files**: Shows, per kind, what is idle for 1, 3, 7 and 30 days, and what Delete removes at the chosen idle time.
- **Terminal color schemes**: Settings → Terminal → Appearance offers iTerm-style schemes (iTerm2 Default, One Half, Dracula, Tokyo Night, Catppuccin Mocha, Gruvbox, Nord, Monokai, Solarized) or an imported `.itermcolors` file, minimum contrast, bold in bright colors, and colored URLs and file paths. "Program colors" maps the fixed 24-bit colors agent CLIs paint with onto the scheme.
- **Agents report quota by themselves**: The Claude status line bridge installs automatically, an Antigravity status line bridge keeps the quota that CLI hands its status line, and Codex counts its session log. Those profiles are no longer frozen or typed into at launch; the inline `/usage` probe stays as a fallback.
- **Always Awake for hours**: A third schedule keeps the machine awake for a set number of hours (10 by default, up to a week).
- **Agent pane console buttons**: Export, Clear and Renew console beside Attach files.
- **Antigravity logo**: Claude, Codex and Antigravity use one logo set everywhere; the empty editor and the empty pane launcher show an idle cat.
- **Version control**:
  - Branch operations follow the current root project, with a setting to run them on all of its repositories; common branches gain Rename and Checkout and Rebase onto Current with a rollback offer; the Git log lists each branch once with Group by Repository.
  - Worktrees appear under their project in the Branches popup and open in a new window; the branch widget names the project it shows.
  - The title-bar incoming and outgoing counts open a popup listing the commits, and each row opens its diff.
  - Git staging area mode for the Commit tool window (Staged / Unstaged / Unversioned, Commit All when nothing is staged).
  - Show All Files in One Diff View: one scrollable Combined Changes Diff tab.
  - Shelve Silently (`Ctrl+Shift+H`) and Unshelve Silently (`Ctrl+Alt+U`); stash only the selected files.
  - Annotate as of an earlier revision, skipping the commits in `blame.ignoreRevsFile`, with Ignore This Commit.
  - Option to detect changes with the Git command line (`git status --porcelain=v2`) when file protection layers confuse the built-in reader; the working tree status refreshes incrementally.
  - File › New Project from Version Control; folders of changed files are colored by default.
- **Search ignored files**: Find in Files offers Include Ignored Files when nothing is found; Search Everywhere's "Include non-project items" covers ignored and excluded folders.
- **Installer branding**: The Windows setup shows the app logo and branded banners.

### Fixed
- **Quota bars stay live**: A slow scan of running processes (for example on a machine short of memory) no longer freezes every quota bar until it finishes; usage reported by the agent's status line keeps showing within about a second.
- **Turning a guardrail off reaches sub-agents**: Switching "suspend at limit" off from a pane is now saved for that profile, so the sub-agent hook stops blocking new sub-agents too. Pausing monitoring for one terminal ("Monitoring paused for this terminal") now lets that agent start sub-agents as well, while the profile's other agents stay guarded. Before, both switches only lived in the window's memory and the hook kept blocking.
- **Claude profiles in the session "+" menu**: The menu sometimes offered only the default Claude profile. Profiles are now listed even when Agent Quota is off, a menu opened right after start-up waits briefly for the first scan, and a failed scan keeps the last list.
- **Agent file paths open**: Paths with brackets, wrapped across two lines, or containing spaces are underlined on hover, open as one link, and resolve against every project; the clicked path opens, not a neighbor.
- **SSH and RDP**: A failed SSH connect keeps its tab and a saved profile can reconnect; a saved profile whose user name quoting broke now connects; Connect opens a tab and RDP leaves no Recent entries; the Remote Desktop session docks into its pane.
- **Connections rows**: Connect, Edit and Delete show on a hovered connection row.
- **Sessions**: A running agent can be bookmarked from its row; a bookmark lands on the session the pane runs; two Claude panes in one folder no longer swap session files; a worktree agent is listed under the workspace shown.
- **Language servers**: Marksman is no longer restarted for an unsaved Markdown tab, no longer crashes on a bad change range, and a server crash shows the message above the stack trace.
- **Pane layout**: The pane button shows Restore while the pane is maximized.
- **Terminal colors**: An agent's text color stays inside its own colored block.
- **Light-theme dialog controls, weekly quota toggle, preview text selection and connection editing** are corrected.
- **Workspace repositories and Send to Agent**: External workspace members stay in sync with the Commit and VCS repository lists while keeping the project's own repository primary; Send to Agent only targets panes with a running agent.
- **Bundled themes in installers**: Built-in themes are compiled into the app binary so installers and portable builds always ship them.

### Changed
- **Settings revamp and lazy start-up**: Settings are reorganized and parts of the app load on demand; the agent header names the conversation or project, and the quota strip shrinks in split panes.
- **Terminal output paint rate**: Fast output (agent spinners, `btop`) reaches the terminal through a shared gate; a terminal that is not on screen paints at most every 250 ms, and a "Maximum refresh rate" setting can cap visible terminals. Output queues of TTY and debug sessions are bounded with backpressure.
- **New terminals start with your current environment** instead of the environment OmniTerm started with.
- **Built-in plugins and folder structure**: Agent Quota and Always Awake are built into the app; the Node plugin sidecar, its plugins and six unshipped official IDE plugins are removed.
- **Removed Gemini CLI as an agent and the Eclipse keymaps**: Antigravity keeps its `~/.gemini` home and Gemini model quota; IDEA keymaps based on Eclipse start from the IntelliJ preset.
- **Double Ctrl+C keeps the pane**: A second `Ctrl+C` interrupts again instead of closing the session. Closing on double press is still available in settings.
- **Toggle Sessions Panel (`Ctrl+B`)**: Renamed from "Toggle Side Panel" and wired to toggle the Sessions tool window.

### Security
- **Git runs restricted until trusted**: A repository starts in Restricted Mode and runs hooks, filters, diff drivers and signature verifiers only once a trusted scope allows it; MCP Git reads run restricted too.
- **Plugin sandbox hardened**: Sandbox paths are judged before anything is opened (devices, pipes, alternate data streams, reserved names and untrusted network paths refused); writing Git's own files is refused; project-write is a high-risk capability; market reads are capped in size and time and cannot point back to this machine; plugin Git calls run restricted. Official plugins csv-editor, license-header, regex-tester, solidity and string-tools are hardened against crafted input.
- **Share paths stay local**: Images are not read from a network share unless a project is open on it, and the editor follows no LSP link to another share. Mermaid diagrams render with secure settings as sanitized SVG.
- **Dependencies and CSP**: `russh` 0.65.4 (RUSTSEC-2026-0495) and `wasmtime` 49.0.7; the app CSP adds `form-action 'none'`.

## [v0.1.15] — 2026-11-02

### Added
- **VS Code Launch Configuration Runner (`plugins/vscode-launch`)**: Run and debug launch targets defined in `.vscode/launch.json` directly from terminal pane headers.
  - Multi-language debug adapter synthesis for Node.js (`pwa-node`), .NET / C# (`coreclr`, `dotnet`) via `netcoredbg` DAP adapter, Python (`debugpy`), Go (`delve`), Rust (`cargo`), and system browsers (`chrome`, `msedge`, `firefox`).
  - VS Code and VSCodium Extension Host runner (`type: "extensionHost"`) expanding `${execPath}` and active development directories.
  - Asynchronous background watcher pre-launch task unblocking: tasks matching `$tsc-watch` or `isBackground: true` unblock the main launch upon compilation readiness regex without hanging.
  - Multi-console drawer docked below terminal panes with tab switching, ANSI colors, output search filter, and process tree termination.
  - Interactive console tabs with `<Tooltip>` integration and `Stop & Close Console` process termination.
- **Terminal Pane Color Settings**: Added "Use different color for each terminal pane" toggle under Settings → Appearance (default ON). When disabled, all terminal panes adopt the active theme accent color (`var(--theme-accent)`).
- **External URL Launching**: Native `open_url` Tauri command and `omnitermAPI.app.openUrl` bridge to open HTTP/HTTPS links in the system's default browser from terminal link menus and launch consoles.
- **Floating Copy Feedback**: Pixel-accurate floating theme-styled "Copied" badge at the cursor position on right-click copy in terminal panes and launch consoles.
- **Settings Data Tab & Contributors**: Dedicated Data settings tab for backup/restore operations and GitHub Contributors list under Settings → About.

### Changed
- **Appearance & Settings Modal Polish**:
  - Renamed the Artwork settings tab to **Appearance**, displaying custom idle and loading art previews in a compact 4-column responsive grid.
  - Widened the Settings navigation sidebar to 14rem (`w-56`) and modal dialog container to 922px (`max-w-[922px]`).
  - Vertically centered theme and launch trigger buttons in pane headers and title bar.
  - Expanded launch trigger click zone to cover the launch configuration name and trigger button seamlessly.
- **Aligned desktop title-bar controls**: Zoom reset, appearance picker, global font-size stepper, light/dark toggle, and native minimize/maximize/close buttons share a consistent 24 px vertical alignment inside the 28 px draggable bar. Native window buttons use 32 px slots, and all interactive controls remain in a non-draggable region.
- **TLR theme**: Replaced the Compact built-in with **TLR** (internal ID `terminal-paper`), with a paper-and-graphite light palette and a warm-graphite dark palette. Retired Compact, ClickHouse and Volt Agent from the selectable theme catalog, with legacy selection migration.
- **Customizable terminal controls**: Header/footer actions default to enabled, are ordered using compact accessible switches, and overflow into the three-dot menu as panes narrow. The current-directory action appears inline when room allows and supports `Ctrl+Alt+N`.

### Fixed
- **Safe startup session restoration**: Reopen saved panes as plain shells in their last working directories. Never automatically relaunch an AI coding TUI just because an agent previously ran in that pane or a different pane with the same folder; interrupted agents remain available for explicit Resume.
- **Settings layout**: Smaller switch controls no longer compress their rows; the Terminal Header & Footer description spans the full available width, and the General Preferences summary stays clear of the Open Log button.
- **Theme and window polish**: Aligned TLR previews, status indicators, and square-corner styling with the desktop shell and its Windows window-rounding behavior.
- **Native toolbar alignment at non-default zoom**: Removed the theme picker trigger's inline baseline gap so its border aligns with the zoom, font-size, and mode buttons even at 80% app zoom.
- **Theme-correct switches**: Global and per-terminal toolbar switch tracks/thumbs now use theme-defined corner radii; TLR uses square corners instead of forced pills.

## [v0.1.14] — 2026-10-07

### Added
- feat: add git commit inspector, diff preview modal, and editor shortcuts (@Hai Nguyen)
- **Git Commit Inspector & Diff Preview**: View commit metadata, changed files, and inline diff previews directly from the Git graph.
- **Git Favorites**: Bookmark and quickly navigate favorite repositories and branches.
- **Double Shift / Project Search**: Quickly search and open project files with Double Shift or `Ctrl+P`.
- **Editor Shortcuts & Customization**: Configure editor keymaps, code folding, and column ruler in the built-in editor.

## [v0.1.10] — 2026-09-28

### Agent Quota (new bundled plugin)
- **No credentials, no network**: Quota comes only from the agents' own CLIs and Codex's session logs; no token is read and no request is made, enforced by a build-failing test. Antigravity is not monitored.
- **Profiles by launcher**: A terminal started with a profile launcher such as `claude-th` is probed and woken through that same launcher (`claude-th -p /usage`), so profiles whose directory does not follow their name are read correctly.
- **Security-scanner-safe process handling**: Suspend uses documented Win32 thread APIs instead of `ntdll!NtSuspendProcess`; other processes' memory is read only where it decides something (script hosts, the launcher's `cmd.exe`, one agent's profile variable); tests no longer copy or rename system executables. A Defender ML heuristic had flagged the previous test binary.
- **Quota lines in every agent terminal**: Terminals running Claude Code or Codex show session, weekly and (when reported) monthly quota lines, coloured by zone relative to your limit, with a draggable limit line — now labelled with its own number — and escalating lightning, fire, burning and danger animations as usage nears it. Lines adapt to narrow panes.
- **Weekly auto-hide and a usage-pace glyph**: The weekly line hides itself while under 20% is used and its reset is more than 50 hours away (a Display setting, on by default; the 5h line's tooltip still notes it). A turtle/rabbit/plane/superman glyph next to the 5h line shows whether usage is projected to land under, at, or over the limit by reset.
- **Friendly reset times**: A reset on the next calendar day reads as `tomorrow 09:30` instead of a bare countdown; every reset's tooltip also shows the absolute local date and time.
- **Global limits per agent, custom limits per terminal — draft, then Apply**: Settings → Agent Quota and the per-terminal popover both edit a local draft; nothing changes until Apply (disabled while a wake prompt is unsafe), Reset discards the draft, and an "also reset terminals with custom settings" checkbox folds in what used to be a separate "Apply to all terminals" banner.
- **Suspend at the limit**: On by default. The agent and its AI sub-agents are frozen (scripts keep running), a watchdog confirms usage has stopped rising, and the agent resumes after the reset. Turning suspend off always asks for confirmation.
- **Smart polling and wake-up**: Quota is read more often during heavy work and rarely when idle. Every open profile can be woken by hand from quick settings, or after each reset to start a new session window; a spent week is never woken.
- **Quota at an agent's first launch, read from the agent itself**: `claude -p /usage` can answer with only the "What's contributing to your limits usage?" report, leaving a new agent with no quota. The first time a profile's agent is seen (just started, not yet typed into), OmniTerm types `/usage` into it, reads the panel, closes it and gives the keyboard back — keystrokes typed meanwhile are kept and sent afterwards, and a "Reading quota…" hint explains the pause. Anything else falls back to the background `-p /usage` read.
- **Clearer quota lines**: A line now reads `[ used | remaining safe | danger zone ]`: the fill takes one colour from used ÷ limit (so moving the limit re-colours it at once), the danger zone past the limit is always drawn, the used % sits in the middle of the fill and the danger zone's size in the middle of the danger zone, in larger type.
- **Weekly line on demand**: Each terminal's quota settings have "Show weekly quota" to show the weekly line even while the global auto-hide hides it, and the global setting now reads "Auto-hide weekly quota — hide while weekly usage < N%".
- **Agent loading artwork in the header**: With Agent loading artwork on, a busy agent pane's header shows its pace artwork travelling across an activity zone that runs from the title to the header's centre. Uploads are made per slot in the built-in set; the separate "Custom artwork overrides" section is gone.
- **Loading artwork tiers follow the room left, at a readable pace**: The header artwork is now picked only by how much of the 5h limit is used — the cat up to 40%, the horse up to 70%, the airplane up to 85%, sonic past that — and each travels at its own pace (the cat very slowly, the horse slowly, the airplane a little slower than normal, sonic at the normal pace). The artwork is larger (normal fills the header row; large stands slightly taller), the numbers in a quota line are larger, and the danger zone past the limit no longer has its own striped background: it shares the track with the remaining safe range, with the limit marker between them.
- **Simpler Agent Quota settings**: The Agent Quota settings tab is now split into three groups — Agents, Quota lines and Loading artwork — shown one at a time, each next to a live preview of what it controls. Each agent is a single row with its monitor switch and a one-line summary ("5h 90% · Weekly 95% · Monthly 95% · Suspend on · Wake off"); expand it for Limits (with a preview line per window), Protection and Wake-up. Long explanations moved into tooltips. The artwork switch is now called "Agent loading artwork" and says that off shows the plain running dots. Each tier card shows its range (Slow ≤40% of limit, On-track 41–70%, Fast 71–85%, Critical >85%), and a preview animates all four tiers at the chosen speed and size, in light or dark.
- **Profiles dashboard in Agent Quota**: Quick settings → Profiles lists every profile you can start (`~/.claude` and every `claude-<name>` launcher on your PATH or in `~/.local/bin`). Press Fetch all to read each profile's 5h and weekly quota, with bars, reset times and a status per profile, and get a "Use now" suggestion with the command to type. The suggestion favours 5h room left and weekly quota that is about to reset unused, skips profiles at a limit and names the one that frees up first when none has room. Reading only happens when you fetch; nothing is polled, woken or suspended.
- **Profiles dashboard polish**: The dashboard lists Claude profiles only for now, is no longer see-through (it used a theme colour that did not exist), and can be dragged by its header to uncover what it sits on.
- **Loading artwork up to the controls, calmer and easier to see**: The activity zone now runs from the title right up to the theme button, because the header controls take only the width their buttons need. Every tier travels at half its former speed, the horse and airplane are drawn twice as large, and the artwork no longer blocks clicks on the terminal's first row.
- **Quota lines line up, in light themes too**: The 5h, weekly and monthly tracks of a strip are always the same width, whatever their reset text. The unused part of a track follows the theme — a very light grey in light mode instead of black — and numbers beside a short fill use the theme's text colour.
- **No leftover header icon setting**: The per-agent "Header icon" (custom emoji) row is gone from the Agents group: a busy header shows the loading artwork, and the agent badge always uses the agent's own logo.
- **Quick settings and a live activity-bar icon**: A pinnable activity-bar icon (lit while monitoring is on, not just while its popover is open) and `Ctrl+Alt+Q` open quick settings with per-agent switches, every open agent terminal, and wake-all / resume-all. Disabling the plugin in the Plugin Manager now stops the engine and thaws anything frozen within seconds — no app restart needed either way.

### Resumable Claude sessions
- **Interrupted-session recovery, without guessing**: OmniTerm now detects which pane runs Claude (and which profile) from its own process tree — the same detection Agent Quota uses — and resolves its session file from that profile's own project directory. No terminal output is scanned, no unvalidated session id or profile name is ever run as a command, and no prompt text is stored.
- **An interrupted pane offers to resume**: A pane restored after the app closed or was killed shows the agent, profile, folder and the exact resume command (copyable), only when a real session was found. Resuming opens a fresh pane; a live, running agent is never shown this overlay.
- **A dashboard of interrupted and bookmarked sessions**: The empty/waiting view lists resumable sessions, bookmarks first, with their work item, folder, state and relative time, plus Resume and Remove. Unbookmarked sessions expire after 14 days and are capped at 20; bookmarks never expire.
- **Bookmarks that stick**: The bookmark button sits right after the agent's title in every terminal header (single view included) and stays lit for as long as the session is bookmarked; click again to remove it. A bookmark survives its pane closing, and one clicked before Claude has saved its session is queued and applied as soon as the session id is known. Previously the 5-second pane poll overwrote every bookmark and closing the pane deleted it.
- **A Bookmarks view**: A new activity-bar panel lists bookmarked (running or saved) and interrupted sessions grouped by profile and folder, with search, Resume / Show terminal / Remove, and pinned profile + folder workspaces that open a fresh agent (for example `claude-work` in that folder) in one click.
- **Resume survives a hard kill**: Stored sessions, bookmarks and pins are also written atomically to `agent-sessions.json` in the app data folder and merged back at startup, so killing the app (Task Manager, `taskkill /F`) no longer loses the last few seconds of WebView storage. A pane recreated at startup keeps its session while `claude --resume` starts, instead of being untracked by the first poll.
- **Launcher profiles resolve their sessions**: A Claude started through a profile launcher such as `claude-work.cmd` now has its session files looked up in the folder that launcher's `CLAUDE_CONFIG_DIR` points to, not `~/.claude`, and every resume command carries its launcher/profile. OSC 7 working directories on Windows (`file://host/C:/…`) are normalized, so a pane that `cd`-ed still finds its session.
- Codex and Antigravity resume are not yet offered — Codex is detected but its session-file format still needs mapping, and Antigravity's resume syntax needs confirming; both are tracked for a follow-up.

### Terminal & Sessions
- **Restart restores layout and working directories, not processes**: OmniTerm now persists pane/tab placement plus each terminal's last working directory and recreates fresh shells on the next launch instead of resuming daemon-owned process state.
- **Process-persistence modes removed**: Removed the per-terminal Keep running, Freeze while closed, and Recover after reboot controls. New GUI PTYs always use close-with-app lifetime semantics.
- **Daemon lifetime follows the GUI**: Losing the final GUI lease terminates owned PTYs and allows the session daemon to exit, while same-app detach/reattach continues to preserve a live terminal process.
- **Retryable startup recovery**: Restored panes keep their saved cwd/layout metadata authoritative until native startup succeeds, and individual failed panes can be retried without reopening closed panes or resetting the current layout.
- **Unicode input and display in terminal panes**: Typing and IME composition (Chinese, Japanese, Vietnamese, and other non-Latin scripts) now round-trips correctly through the pane, including Windows Telex/IME composition that previously produced duplicated or garbled characters.
- **Command completion setting**: A new General setting toggles PowerShell's inline (PSReadLine) prediction on or off per the user's preference, default ON; a POSIX/UTF-8 codepage bootstrap still runs either way.
- **Stop no longer leaves garbled terminal output**: Force-killing a pane's foreground process (Stop) now clears mouse-tracking, bracketed-paste, cursor-visibility, and alt-screen modes the process left enabled, instead of leaving raw escape sequences visible in the pane.
- **Terminal header status restored to the master look**: The header shows the small oscillating running indicator again while a process or agent works (it wrongly showed the hollow "Idle" ring for busy agents), and the 88px loading GIF that made header buttons jump in and out of the overflow menu is gone.
- **Header title shows the agent's work item**: An agent pane's header now leads with the task title the agent sets on its terminal (for example `Fix header status`), with the folder as quieter context, and tabs read the same way.
- **One agent identity everywhere**: The pane header, tabs, launch page, interrupted-session overlay and Bookmarks view use the same agent badge (honouring an Agent Quota emoji), with the agent and profile named in its tooltip instead of spelled out. The footer no longer repeats the header's agent icon, status, pasted-image button or stop/clear/copy/save; it keeps location, shell, metrics and your configured footer actions, and now shows the live working directory in split panes.
- **Renewed panes stay live**: A renewed pane (plain pwsh or Claude Code) used to end up showing Error or Reconnect with its input dead: the replaced process's late "closed"/"error" was delivered to the new session under the same pane id. Messages from a replaced session are now dropped.
- **Header controls stay put**: Renew, the session picker and close sit in an anchored group at the right of each terminal header, and the status/running animation has its own fixed area next to the title, so switching between idle and processing never moves a button.
- **Latency shown as signal bars**: The footer's TCP latency uses signal bars graded by latency (good / fair / slow / poor) instead of a lightning bolt that read as a warning on a healthy link.
- **Renew lives in each terminal header, and no longer closes the tab**: The renew button moved from the top bar into every local pane's header. Renewing used to close the pane it renewed (the old process's exit triggered close-on-exit); it now reopens in place, restarts the pane's agent with its own profile even without a stored session, sends `/clear` to Claude Code (`/new` elsewhere) as a separate command and submit for the in-agent strategy, and reports failures.
- **Vietnamese Telex typing no longer loses, doubles or respawns characters**: Space, hyphen and other punctuation used to commit a Telex word early and empty the terminal's hidden input while Windows was still composing in it; Windows then re-inserted the word and it reached PowerShell or the agent twice. A single bridge now forwards every IME edit as the difference from what the terminal already has (Backspaces, then the new letters), so an edit reported twice sends nothing, compositions are sent once when Windows ends them, and the order of a word and the delimiter after it is kept.
- **Vietnamese Telex (Windows built-in) no longer duplicates text**: Typing with the Windows 10/11 Vietnamese Telex keyboard in PowerShell or an AI agent could send a word twice (`tie` + `e` arrived as `tietiê`): the IME types and corrects letters in place in the terminal's hidden input, and xterm re-sent the whole corrected text. Those edits are now forwarded exactly as typed — a correction becomes Backspaces plus the new letter — and xterm no longer sees the keystrokes the IME handles.
- **Ctrl+Alt+V script paste stays readable and editable**: The pasted block no longer draws a tinted gutter or a hint over the script's last line — both covered long lines, and stayed on top of the output (or of a `Clear-Host`) after the script ran. A thin bar marks the block only until Enter, Ctrl+C or Esc, and every line OmniTerm adds is short (the header comment says how to run it; the `Output` divider is its own tagged line), so a narrow pane no longer wraps them into PSReadLine's redraw.
- **Attachments you can find and clear**: Images and files pasted or dropped into an AI agent pane are now kept in the app's own attachments folder instead of the OS temp directory. A paperclip in the pane footer lists what that pane attached — thumbnails for images, with View and Open (for document and image types) — plus "Open attachments folder". Copying files in Explorer and pressing Ctrl+V, or dragging files onto an agent pane, now attaches them too; their stored paths are typed into the prompt. Settings → General → Attachments shows how many files are stored and how much space they take, opens the folder, and clears everything (including images older builds left in the temp directory) after a confirmation. The pane header no longer has its own pasted-image button.
- **Ctrl+Alt+V multi-line PowerShell paste, explained and marked**: Settings → Keyboard Shortcuts now explains the shortcut. The pasted block is tagged `# >>> OmniTerm…` / `# <<< end of pasted script` around your verbatim lines, marked by a thin accent gutter until it runs, and prints an `========== Output ==========` divider on a new line when it runs. Outside a local PowerShell pane (cmd, WSL, SSH, an agent) it does an ordinary paste, and Alt+V passes through to plain shells again.
- **Pane header actions reordered**: Pane header buttons now read current-directory, stop, clear, copy, detach, theme, font size, fullscreen, session picker, close — matching the intended visual grouping.
- **Theme button matches other pane header controls**: The pane header's theme-switch button no longer draws a border/outline, consistent with the other icon buttons in the same row.
- **Debug builds no longer break Node/Bun CLIs in panes**: A debug build launched from a debugger (e.g. VS Code's JS debugger) previously leaked its `NODE_OPTIONS`/`VSCODE_INSPECTOR_OPTIONS` inspector hooks into every pane's environment, causing Node/Bun-based CLIs such as Claude Code to exit immediately with no output. Debug builds now strip those variables before any session starts; production builds are unaffected.

### Reliability, Tests & Documentation
- Added integrated renderer coverage for fresh-shell reconstruction, saved-cwd restore, pending acknowledgement, targeted retry, and layout retention.
- Synchronized the terminal lifecycle, PTY detach, frontend/Rust session component specs, source inventories, README, and settings-transfer documentation with the layout/cwd-only restart model.
- Hardened the shared mock-app workspace test path so the full Rust workspace gate is deterministic on Windows.
- Added regression tests for IME/Unicode input handling, the command completion setting, the terminal interrupt mode reset, and debug-build environment stripping.
- Closed Rust branch-coverage gaps: the command-completion setting's "on" argv path was only exercised by a Windows-gated test, so Linux CI never ran it; and `session-core`'s `spawn_reader`/`acknowledge_flush` never had their poisoned-lock recovery and stale-acknowledgement branches tested. All four now have dedicated regression tests.
- Removed obsolete live freeze/resume machinery left behind after process persistence was removed; only guarded legacy Unix orphan cleanup remains, with focused coverage for identity-match, incomplete-record, and recycled-PID branches.

## [v0.1.9] — 2026-09-21

### Terminal & Sessions
- **Immediate session-preserving Stop**: Local pane Stop now snapshots the running process tree, sends ETX, terminates only the pre-existing descendants, and leaves the root shell/PTY alive for the next command. SSH Stop sends ETX directly; the delayed Force-kill escalation is gone.
- **Current-directory pane launch**: Local pane headers expose an icon action and fixed `Ctrl+Shift+N` shortcut to open the same shell in the pane's live working directory, reserving a newly exposed pane when the layout expands.
- **Current working folder status**: Pane headers and the active-session status bar resolve live cwd updates, preferring the deepest matching workspace-folder alias before falling back to the raw folder basename.
- **Persistent close-confirm preference**: “Apply to all (Don't ask again)” now persists across launches, with a General setting that can restore the connected-terminal confirmation dialog at any time.
- **Freeze while closed**: Per-session Freeze mode suspends the process tree while no GUI is attached and resumes it with buffered output replay when OmniTerm returns.
- **Close with OmniTerm remains the default lifetime**: New shells and agent sessions close with the app unless the user selects Keep running, Freeze while closed, or Recover after reboot.
- **Safer recovery bookkeeping**: Frozen-session manifests update immediately on resume and recovery avoids signaling recycled process IDs.

### Workspace & Launching
- **Default workspace selection**: General settings can choose last-used, system home, a workspace root, or a pinned folder for launches that do not specify a location.
- **Faster New Terminal folder launches**: Double-clicking a workspace folder immediately opens the default shell there, and New Terminal hover text shows the exact shell kind and directory before launch.

### Settings & UI
- **Whole-settings export/import**: Preferences, shortcuts, and custom themes can be exported in one validated envelope and imported with merge or replace semantics.
- **Pane controls use themed tooltips only**: Native button/pane `title` attributes were removed in favor of accessible labels and the application tooltip system; unlabeled buttons receive a delegated themed fallback.
- **Responsive pane actions**: The current-directory action uses a larger icon, participates in the three-dots overflow menu, and returns inline together with the other controls whenever pane width allows.
- **Sidebar label readability**: Sidebar labels remain fully readable at rest and only truncate when required by the hover interaction.

### Windowing & Layouts
- **Layout shrink compaction**: Shrinking from a larger pane layout removes empty visible slots before hiding active terminals, preserving visual order and following the focused pane when it moves.
- **Pane-geometry terminal refit**: Visible xterm instances refit immediately and again on the next paint after layout changes so canvas/text geometry settles to the final pane size.
- **App fullscreen (F11)**: OS-level fullscreen can hide application chrome while keeping the status bar visible, with Escape restoring the normal window.
- **Split panes stay contained**: Divider changes use percentage geometry and clipping instead of allowing oversized terminal canvases to create horizontal desktop scrolling.

### Reliability, Coverage & Documentation
- Hardened native image paste/session process handling and kept process interruption independent from unreliable activity probes.
- Added focused Rust branch coverage for the local session interrupt paths so the repository's 85% Rust branch gate covers the new Stop implementation.
- Local pre-push Rust checks keep Cargo build caches in the OS temp directory by default, avoiding repository-drive exhaustion while preserving an explicit `CARGO_TARGET_DIR` override.
- Synchronized session, layout, settings, frontend/Rust source inventories, and release notes with the shipped v0.1.9 behavior.


## [v0.1.8] — 2026-08-26

### Added
- feat(ui): pasted-image history viewer with pager (@the-long-ride)
- feat(ui): pane-header button opens pasted-image viewer (@the-long-ride)
- feat(ui): full-res pasted-image viewer modal (@the-long-ride)
- feat(clipboard): report saved image bytes to pane viewers (@the-long-ride)
- feat(ui): per-session pasted-image store (@the-long-ride)
- feat(plugin): always-awake status becomes switch (@the-long-ride)
- feat(ui): rename clickhouse theme to compact (@the-long-ride)
- feat(ui): new-terminal menu enter opens folder (@the-long-ride)

### Fixed
- fix(ui): keep new-terminal menu cursor visible (@the-long-ride)
- fix(ui): new-terminal menu arrows survive typing a search (@the-long-ride)
- fix(ui): latch agent title for image paste (@the-long-ride)
- fix(ui): menu arrows die after typing a search (@the-long-ride)
- fix(ui): theme menu fits short window viewports (@the-long-ride)
- fix(ui): resend pty dims when session ready (@the-long-ride)
- fix(terminal): drop trailing line from copy-last-output (@the-long-ride)
- fix(terminal): copy-last-output, pane stop, image paste per agent (@the-long-ride)

### Changed
- docs(specs): add pasted-image viewer spec, sync inventories (@the-long-ride)

### Refactored
- refactor(ui): extract ctrl+wheel font resizer from TerminalView (@the-long-ride)

### Tests
- test(ui): pin menu arrow-key event bubbling (@the-long-ride)


## [v0.1.7] — 2026-08-24

### Added
- feat: session freeze lifecycle, native auto-updater, and terminal UX batch (@Thế Long)
- feat: focused-slot reattach pulse, shortcuts bridge, API surface (@the-long-ride)
- feat: alt+click cursor positioning + pane-header copy menu (@the-long-ride)
- feat: default workspace choice for new terminals (@the-long-ride)
- feat: versioned settings export/import across four stores (@the-long-ride)
- feat: native updater release infra + settings UI hooks (@the-long-ride)
- feat: paste clipboard images into terminal agents (@the-long-ride)
- feat: folder aliases and live cwd in pane headers (@the-long-ride)
- feat: session freeze + close-with-app default (@the-long-ride)

### Fixed
- fix: align unix suspend API with ProcIndex snapshot (@the-long-ride)
- fix: detach window UX polish + stop button live flag + force-kill timer (@the-long-ride)
- fix: always-awake plugin bounded retry + jiggle improvements (@the-long-ride)
- fix: exclude trailing shell prompt from copy-last-output (terminalCopyExtract) (@the-long-ride)
- fix: gate updater plugin on OMNITERM_UPDATER_PUBKEY env var (lib.rs + update_manager) (@the-long-ride)
- fix(ui): promote detach/fullscreen out of the overflow menu (@the-long-ride)
- fix(ui): clip split panes instead of horizontal scroll (@the-long-ride)

### Changed
- docs: spec + changelog updates for shipped features (@the-long-ride)
- perf: cut redundant daemon I/O, scans and render churn (@the-long-ride)
- docs: sync freeze, default policy and pane clip specs (@the-long-ride)

### Refactored
- refactor: workspace, pty-resolve, probe, and util cleanup (@the-long-ride)
- refactor: window control, themes dir-swap retry, rdp cleanup (@the-long-ride)
- refactor: plugin host rpc + management cleanup (@the-long-ride)

### Tests
- test: cover manager state-dir failure, exclude plugin Wry instances (@the-long-ride)
- test: cover transfer/manifest error paths, exclude updater arms (@the-long-ride)
- test: always-awake poller + native entry updates (@the-long-ride)
- test: ipc + command integration coverage refresh (@the-long-ride)
- test: stop-button escalation regression coverage (@the-long-ride)
- test: settings transfer + backup section UI coverage (@the-long-ride)
- test: split oversized Rust test modules by responsibility (@the-long-ride)

### Other
- pull latest ME (@the-long-ride)


## [v0.1.6] — 2026-08-20

### Terminal & Sessions
- **Interactive link and path menu**: Modifier-clicking (Ctrl on Windows/Linux, Cmd on macOS) on detected URLs or filesystem paths opens an overlay menu to copy the link/path or open it in the default browser or OS handler. The legacy right-click action remains dedicated to copying selections and pasting.
- **Session Stop and Clear buttons**: Pane headers provide Stop (Ctrl+C) and Clear (Ctrl+L) icon buttons for active sessions, offering instant terminal clearing without polluting shell command history.
- **New terminal launcher menu**: Replaced the previous modal dialog with an inline dropdown menu accessible from the title bar, activity bar, and session tabs to quickly launch default shells, custom shells, workspace folders, or saved connections.
- **Session recovery overlay**: Displays a clear feedback overlay with a restart button when an attached terminal session disconnects or exits unexpectedly.
- **Session layout persistence**: Snapshots active tabs, view groups, and focused pane configuration to local storage so layout state automatically restores across application restarts. Local shells reopen in their last working directory, and agent sessions replay their resume command.
- **Cross-restart scrollback caching**: Stores raw PTY output in IndexedDB per session and replays it upon reconnecting, preserving terminal output history across restarts.
- **Agent-aware activity tracking**: Automatically parses OSC terminal titles to detect AI coding agents (Claude, Gemini, Aider, Cursor, etc.), differentiating autonomous agent activity and tool sub-processes from idle typing states.
- **Oscillating running indicator**: Pane headers display a smooth oscillating dot animation with ghost trails while a session is actively running, reverting to idle when work completes.
- **Responsive session controls**: Terminal control buttons dynamically measure available header and footer space, moving overflow items into a dropdown menu on narrow panes.
- **Per-terminal persistence policy menu**: Pane header and footer persistence controls open a popover menu allowing users to toggle lifetime policies between None, Window, Hybrid, and App.

### Windowing & Layouts
- **5-pane and 7-pane grid layouts**: Added Grid 5 (`Ctrl+5`) and Grid 7 (`Ctrl+7`) multi-pane layouts with orientation toggling between top-stacked and left-stacked arrangements.
- **Windows 11 window corner rounding**: Configured transparent, shadowless native window framing paired with dynamic CSS corner rounding (`useWindowRounding`) that automatically un-rounds when maximized.
- **Layout shortcut hints**: Added keyboard shortcut tooltips and quick orientation cycling across all grid modes (1 through 8 panes).

### UI Components & Primitives
- **Shared UI primitives**: Added standardized `Button`, `Keycap`, `KeycapCombo`, `Tooltip`, `SessionStatusIndicator`, and `SessionFooterBar` components with theme-adaptive styling.
- **Consolidated settings modal**: Unified settings into a single tabbed dialog (`SettingsModal`) covering General preferences, Appearance, Plugins, Updates, and Keyboard Shortcuts.
- **Workspace panel theme styling**: Styled workspace rows and secondary surfaces with dedicated theme background and sidebar tokens for clear visual hierarchy.
- **Themed global scrollbars**: Styled thin custom scrollbars matching active theme colors.

### Backend & Platform Integration
- **Safe OS path opening**: Introduced the `open_in_system` Tauri command with strict path validation that blocks URL schemes, control characters, and invalid input before invoking OS handlers.
- **Quick shell overrides**: Extended `open_quick_shell` to support renderer-supplied working directory and command overrides for seamless agent session restoration.
- **Public protocol helpers**: Exposed `cap_cwd` and `cap_command` helper functions from the protocol crate for consistent argument length-capping across launcher paths.
- **Process monitoring runtime dependency**: Moved `sysinfo` to a runtime dependency in the desktop app to ensure process-tree inspection works reliably in packaged release builds.

### Developer Experience & Tooling
- **Orphaned dev port recovery**: Added `free-dev-port.mjs` to automatically reclaim port 5173 from lingering Vite instances before starting dev servers.
- **Windows dev server stability**: Configured Vite file watching to ignore Cargo `target/` directories, preventing EBUSY file-lock crashes during build-script compilation.
- **Automated spec documentation tests**: Added validation test suites ensuring specification documents and source module inventories stay in sync with the codebase.
- **Expanded Rust test coverage**: Broadened unit and integration branch test coverage across the session daemon, client transport, and system pollers.

## [v0.1.5] — 2026-08-15

### Packaging & Release
- Resolved portable plugin host path resolution in packaged release builds.

## [v0.1.4] — 2026-08-14

### Workspace Management
- **Composite workspaces**: Supported workspaces with multiple local folder roots and nested workspace references.
- **Workspace import**: Added import support for VS Code and VSCodium `.code-workspace` and `.workspace` files while preserving local paths and names.
- **Inline folder renaming**: Enabled double-click inline renaming of workspace roots directly within the workspace tree panel.
- **Drag-and-drop hierarchy**: Added drag-and-drop support for nesting folders, moving items, and reordering sibling entries.
- **File and folder pinning**: Pinned important files and folders to the top of their parent section.
- **Filter search**: Added text filtering for selected-types and selected-files views without modifying saved selections.

### UI & Appearance
- Enhanced styling for background blur settings and waiting panes.
- Refined multi-resolution Windows app icons with a simplified front-terminal crop for crisp rendering at 16–48 px.

### Platform & Automation
- Configured GitHub Actions multiplatform release workflows for Windows portable/installer executables, Linux AppImages/debs, and macOS disk images.
- Added SSH remote URL verification to repository identity guards.

### Bug Fixes
- Validated workspace ID existence before checking folder parameters in workspace entry scans.
- Cleaned up unused variables and fixed test regressions across workspace panels and bridge contracts.

## [v0.1.3] — 2026-08-13

### Features
- Added background blur plugin support and configurable view groups for organizing terminal panes.
- Integrated repository agent skills for Claude Code, Copilot, and opencode.
- Added GitHub identity guard tooling for verifying local commit and push identities.

### Bug Fixes & Improvements
- Stabilized terminal and workspace user interface interactions.
- Established canonical repository code writing rules and size limits.

## [v0.1.2] — 2026-08-12

### Tooling & CI
- Added GitHub identity guard tooling for repository-local account locking.
- Fixed release workflow build arguments.
- Added repository code writing standards.

## [v0.1.1] — 2026-08-08

### Customization & Plugins
- Rebuilt Theme Remix around a live side-by-side dark and light mode preview.
- Migrated Always Awake plugin to a standalone contribution with its own stylesheet and Settings panel integration.

### Architecture & Testing
- Refactored Rust backend into modular workspace crates (`crates/app-core` and `crates/app-protocol`) and organized the frontend under `ui/`.
- Expanded test coverage across frontend components and plugin rejection paths (reaching 91.3% JS/TS branch coverage).
- Configured virtual display (Xvfb) for headless Linux CI test execution.

## [0.1.0] — 2026-07-31

### Core Features
- **Multi-window terminal hub**: Built offline multi-window local, SSH, and RDP terminal manager using Tauri 2 (Rust) and React.
- **PTY backend**: High-performance per-session PTY engine powered by `portable-pty` / ConPTY with xterm.js frontend rendering.
- **Detachable panes**: Moved terminal sessions into standalone OS windows with seamless re-attachment to the main window.
- **Workspace management**: Workspace panel with pinned folders, script navigation, and quick file preview.
- **Built-in editor & markdown viewer**: Syntax-highlighted file editor with `Ctrl+S` saving alongside Mermaid diagram markdown rendering.
- **Command palette**: Fuzzy search command palette (`Ctrl+K`) for rapid navigation and quick connections.
- **Theme customization**: Built-in dark and light themes with live remixing and JSON import/export.
- **Plugin architecture**: Node.js sidecar plugin host communicating via JSON-RPC 2.0 over stdio with bundled connection management plugins.

### Security & Privacy
- Zero-credential persistence architecture with no password fields, secret vaults, or credential-saving APIs.
- Suppressed all runtime logging in production release builds (`release_max_level_off`).
- Direct in-band interactive typing for SSH passwords.
- Strict Content Security Policy on renderer webviews.
- Single-instance gating routing secondary launches to the existing window.

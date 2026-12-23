//! Which processes count as agents running outside OmniTerm.

use super::*;

fn row(pid: u32, parent: u32, image: &str, cmd: &[&str]) -> ProcRow {
    ProcRow {
        pid,
        parent,
        start_time: 100 + u64::from(pid),
        image: image.to_string(),
        cmd: cmd.iter().map(|arg| (*arg).to_string()).collect(),
        env: Vec::new(),
    }
}

fn found(rows: &[ProcRow], own: &[u32]) -> Vec<u32> {
    let own = own.iter().copied().collect();
    outside_agents(rows, &own, "omniterm.exe")
        .into_iter()
        .map(|index| rows[index].pid)
        .collect()
}

#[test]
fn finds_an_agent_in_another_terminal_and_not_omniterms_own() {
    let rows = [
        row(10, 1, "WindowsTerminal.exe", &[]),
        row(11, 10, "pwsh.exe", &[]),
        row(12, 11, "claude.exe", &["claude"]),
        // OmniTerm's session service, whose launcher is gone, and a terminal of it.
        row(20, 2, "omniterm.exe", &["omniterm", "--sessiond"]),
        row(21, 20, "pwsh.exe", &[]),
        row(22, 21, "claude.exe", &["claude"]),
        // A shell OmniTerm knows by its pid alone.
        row(30, 3, "cmd.exe", &[]),
        row(31, 30, "codex.exe", &["codex"]),
    ];
    assert_eq!(found(&rows, &[30]), [12]);
}

#[test]
fn an_agent_started_by_another_agent_is_part_of_it() {
    let rows = [
        row(
            10,
            1,
            "node.exe",
            &["node", "C:/npm/@openai/codex/bin/codex.js"],
        ),
        row(11, 10, "codex.exe", &["codex"]),
        row(12, 11, "cmd.exe", &[]),
        row(13, 12, "claude.exe", &["claude"]),
    ];
    assert_eq!(found(&rows, &[]), [10]);
}

#[test]
fn a_process_without_a_conversation_on_screen_is_left_out() {
    let rows = [
        row(10, 1, "claude.exe", &["claude", "-p", "hi"]),
        row(
            11,
            1,
            "claude.exe",
            &["claude", "--output-format=stream-json"],
        ),
        row(12, 1, "codex.exe", &["codex", "app-server"]),
        row(13, 1, "claude.exe", &["claude", "--type=renderer"]),
        row(14, 1, "node.exe", &["node", "build.js"]),
        row(
            15,
            1,
            "node.exe",
            &["node", "x/@openai/codex/bin/codex.js", "exec", "hi"],
        ),
        // A prompt may say anything.
        row(16, 1, "claude.exe", &["claude", "--resume", "exec"]),
    ];
    assert_eq!(found(&rows, &[]), [16]);
}

#[test]
fn a_recycled_parent_pid_does_not_make_an_agent_omniterms() {
    let mut rows = [
        row(10, 1, "omniterm.exe", &[]),
        row(12, 10, "claude.exe", &["claude"]),
    ];
    assert!(found(&rows, &[]).is_empty());
    rows[0].start_time = 9_999;
    assert_eq!(found(&rows, &[]), [12]);
}

#[test]
fn a_cycle_of_reused_pids_ends() {
    let mut rows = [
        row(10, 12, "pwsh.exe", &[]),
        row(12, 10, "claude.exe", &["claude"]),
    ];
    rows[0].start_time = 5;
    rows[1].start_time = 5;
    assert_eq!(found(&rows, &[]), [12]);
}

#[test]
fn describes_agents_newest_first_without_the_claude_desktop_app() {
    let mut with_profile = row(12, 1, "claude.exe", &["claude"]);
    with_profile.env = vec![(
        "CLAUDE_CONFIG_DIR".to_string(),
        "C:/mock/.claude-work".to_string(),
    )];
    let rows = [
        with_profile,
        row(13, 1, "codex.exe", &[]),
        row(14, 1, "claude.exe", &[]),
    ];
    let place = |exe: &str, folder: Option<&str>| Place {
        exe: exe.to_string(),
        folder: folder.map(str::to_string),
    };
    let places = HashMap::from([
        (12, place("C:/mock/bin/claude.exe", Some("C:/mock/project"))),
        (
            14,
            place("C:\\mock\\AnthropicClaude\\app-1\\claude.exe", None),
        ),
    ]);
    let agents = describe(&rows, &[0, 1, 2], &places, Some("C:/mock"));
    assert_eq!(agents.iter().map(|a| a.pid).collect::<Vec<_>>(), [13, 12]);
    assert_eq!(agents[1].profile_name, "claude-work");
    assert_eq!(agents[1].folder.as_deref(), Some("C:/mock/project"));
    assert_eq!(agents[0].folder, None);
    // The profile folder holds a sign-in: it stays in this process.
    let shown = serde_json::to_value(&agents[1]).expect("an agent is plain data");
    assert_eq!(shown["agent"], "claude");
    assert!(shown.get("profileDir").is_none());
}

#[test]
fn a_folder_loses_its_last_separator_but_a_drive_keeps_it() {
    assert_eq!(tidy_folder("C:\\mock\\project\\"), "C:\\mock\\project");
    assert_eq!(tidy_folder("C:\\"), "C:\\");
    assert_eq!(tidy_folder("/"), "/");
}

#[test]
fn a_pid_that_is_no_agent_is_never_found() {
    assert!(find([], std::process::id(), 0).is_none());
}

#[test]
fn a_codex_profile_is_not_taken_for_print_mode() {
    let rows = [
        row(10, 1, "codex.exe", &["codex", "-p", "work"]),
        row(11, 1, "codex.exe", &["codex", "exec", "-p", "work", "hi"]),
        row(12, 1, "claude.exe", &["claude", "-p", "hi"]),
    ];
    assert_eq!(found(&rows, &[]), [10]);
}

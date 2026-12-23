//! Which agent processes run outside OmniTerm. The rules are pure over explicit rows; `list` is the
//! only part that reads the process table.

use std::collections::{HashMap, HashSet};
use std::path::Path;

use serde::Serialize;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

use crate::agent_quota::agent_detect::{
    classify, image_stem, is_script_host, profile_dir, profile_name, AgentKind, ProcRow,
};
use crate::agent_quota::agent_snapshot;

#[cfg(test)]
#[path = "scan_tests.rs"]
mod tests;

/// An agent the user started in some other terminal.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExternalAgent {
    pub pid: u32,
    /// Seconds since 1970. With the pid it names one process, even after the pid is reused.
    pub started_at: u64,
    pub agent: AgentKind,
    /// The folder it works in, when the system says.
    pub folder: Option<String>,
    pub profile_name: String,
    #[serde(skip)]
    pub profile_dir: Option<String>,
}

/// What a row does not hold: where the program is and the folder it runs in.
#[derive(Debug, Clone, Default)]
struct Place {
    exe: String,
    folder: Option<String>,
}

/// A process with no conversation on a screen: run by a script, an editor or as a server.
fn is_headless(row: &ProcRow) -> bool {
    const FLAGS: [&str; 4] = ["--print", "--output-format", "--input-format", "--sdk-url"];
    const SUBCOMMANDS: [&str; 6] = ["exec", "app-server", "mcp-server", "mcp", "proto", "daemon"];
    let mut args = row.cmd.iter().skip(1).map(|arg| arg.to_ascii_lowercase());
    // A script host's first argument is the script; the subcommand follows it.
    if is_script_host(&image_stem(&row.image)) {
        args.next();
    }
    let args: Vec<String> = args.collect();
    // Codex's `-p` names a profile; it has `exec` for what the others print.
    let prints = classify(row) != Some(AgentKind::Codex);
    args.first()
        .is_some_and(|first| SUBCOMMANDS.contains(&first.as_str()))
        || args.iter().any(|arg| {
            let name = arg.split('=').next().unwrap_or(arg);
            FLAGS.contains(&name) || name == "--type" || (prints && name == "-p")
        })
}

/// The Claude desktop app is also called `claude.exe`.
fn is_desktop_app(exe: &str) -> bool {
    let exe = exe.to_ascii_lowercase().replace('/', "\\");
    exe.contains("\\anthropicclaude\\") || exe.contains("\\windowsapps\\claude_")
}

/// Agents that are nobody's child but the user's: not OmniTerm's (`own` pids, or a process called
/// `own_image`, are above them), not started by another agent, and with a conversation on screen.
fn outside_agents(rows: &[ProcRow], own: &HashSet<u32>, own_image: &str) -> Vec<usize> {
    let by_pid: HashMap<u32, usize> = rows.iter().enumerate().map(|(i, r)| (r.pid, i)).collect();
    let started_elsewhere = |index: usize| {
        let mut seen = HashSet::from([rows[index].pid]);
        let mut child = index;
        while let Some(&parent) = by_pid.get(&rows[child].parent) {
            let row = &rows[parent];
            // A parent younger than its child is a stranger that got the pid of one long gone.
            if !seen.insert(row.pid) || row.start_time > rows[child].start_time {
                break;
            }
            if own.contains(&row.pid)
                || image_stem(&row.image) == image_stem(own_image)
                || classify(row).is_some()
            {
                return false;
            }
            child = parent;
        }
        true
    };
    (0..rows.len())
        .filter(|&index| {
            let row = &rows[index];
            classify(row).is_some()
                && !own.contains(&row.pid)
                && !is_headless(row)
                && started_elsewhere(index)
        })
        .collect()
}

fn describe(
    rows: &[ProcRow],
    found: &[usize],
    places: &HashMap<u32, Place>,
    home: Option<&str>,
) -> Vec<ExternalAgent> {
    let mut agents: Vec<ExternalAgent> = found
        .iter()
        .filter_map(|&index| {
            let row = &rows[index];
            let agent = classify(row)?;
            let place = places.get(&row.pid).cloned().unwrap_or_default();
            if is_desktop_app(&place.exe) {
                return None;
            }
            let dir = profile_dir(agent, row, home);
            Some(ExternalAgent {
                pid: row.pid,
                started_at: row.start_time,
                agent,
                folder: place.folder,
                profile_name: profile_name(agent, dir.as_deref()),
                profile_dir: dir,
            })
        })
        .collect();
    agents.sort_by_key(|agent| (std::cmp::Reverse(agent.started_at), agent.pid));
    agents
}

/// Every agent running outside OmniTerm. `own` holds the pids of its terminals' shells; its own
/// process is added here.
pub fn list(own: impl IntoIterator<Item = u32>) -> Vec<ExternalAgent> {
    let mut system = System::new();
    let mut rows = agent_snapshot::process_rows(&mut system);
    let hosts = crate::agent_quota::agent_detect::script_host_pids(&rows);
    agent_snapshot::fill_command_lines(&mut system, &mut rows, &hosts);
    let agents: Vec<u32> = rows
        .iter()
        .filter(|row| classify(row).is_some())
        .map(|row| row.pid)
        .collect();
    agent_snapshot::fill_command_lines(&mut system, &mut rows, &agents);

    let mut own: HashSet<u32> = own.into_iter().collect();
    own.insert(std::process::id());
    let own_image = std::env::current_exe()
        .ok()
        .and_then(|exe| {
            exe.file_name()
                .map(|name| name.to_string_lossy().into_owned())
        })
        .unwrap_or_else(|| "omniterm.exe".to_string());
    let found = outside_agents(&rows, &own, &own_image);
    if found.is_empty() {
        return Vec::new();
    }
    let pids: Vec<u32> = found.iter().map(|&index| rows[index].pid).collect();
    agent_snapshot::fill_profile_env(&mut system, &mut rows, &pids);
    let places = places(&mut system, &pids);
    describe(
        &rows,
        &found,
        &places,
        agent_snapshot::home_dir().as_deref(),
    )
}

/// One of `list`'s agents, looked up again right before something is done with it.
pub fn find(
    own: impl IntoIterator<Item = u32>,
    pid: u32,
    started_at: u64,
) -> Option<ExternalAgent> {
    list(own)
        .into_iter()
        .find(|agent| agent.pid == pid && agent.started_at == started_at)
}

fn places(system: &mut System, targets: &[u32]) -> HashMap<u32, Place> {
    let wanted: Vec<Pid> = targets.iter().map(|pid| Pid::from_u32(*pid)).collect();
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&wanted),
        false,
        ProcessRefreshKind::nothing()
            .with_exe(UpdateKind::OnlyIfNotSet)
            .with_cwd(UpdateKind::OnlyIfNotSet),
    );
    let text = |path: Option<&Path>| path.map(|path| path.to_string_lossy().into_owned());
    wanted
        .iter()
        .filter_map(|pid| system.process(*pid))
        .map(|process| {
            let place = Place {
                exe: text(process.exe()).unwrap_or_default(),
                folder: text(process.cwd())
                    .map(|folder| tidy_folder(&folder))
                    .filter(|folder| !folder.is_empty()),
            };
            (process.pid().as_u32(), place)
        })
        .collect()
}

/// Without the trailing separator the system reports, except for the root of a drive.
fn tidy_folder(folder: &str) -> String {
    let trimmed = folder.trim_end_matches(['/', '\\']);
    if trimmed.len() < 3 {
        folder.to_string()
    } else {
        trimmed.to_string()
    }
}

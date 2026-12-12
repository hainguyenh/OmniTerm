//! The VS Code launch configurations of several project folders, ready to run without importing
//! them: the Run tool window lists them per project. Each folder's `.vscode/launch.json` is mapped
//! the way an import maps it; only the entries that map to something runnable are listed.

use super::{RunImportSource, import};
use crate::RunConfig;
use serde::Serialize;
use specta::Type;
use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

/// One project folder's runnable VS Code launch configurations.
#[derive(Clone, Debug, PartialEq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LaunchProfiles {
    /// The project folder, as given.
    pub root: String,
    /// The folder's name, for the group heading.
    pub name: String,
    pub configs: Vec<RunConfig>,
}

/// The folder key two spellings of one directory share (case and trailing separators).
fn folder_key(root: &Path) -> String {
    let text = root.to_string_lossy();
    let trimmed = text.trim_end_matches(['/', '\\']);
    if cfg!(windows) { trimmed.replace('/', "\\").to_lowercase() } else { trimmed.to_owned() }
}

/// FNV-1a: a short tag that stays the same for a folder across runs and builds, unlike the
/// standard library's hasher.
fn folder_tag(key: &str) -> String {
    let hash = key.bytes().fold(0xcbf2_9ce4_8422_2325_u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    format!("{:08x}", hash & 0xffff_ffff)
}

/// `root`'s configurations with ids unique across folders (compound members follow) and a
/// working directory under `root`, so a folder other than the window's project runs in place.
fn place(root: &Path, configs: Vec<RunConfig>) -> Vec<RunConfig> {
    let tag = folder_tag(&folder_key(root));
    let placed = |id: &str| format!("{id}@{tag}");
    let ids: HashSet<String> = configs.iter().map(|c| c.id.clone()).collect();
    configs
        .into_iter()
        .map(|mut config| {
            config.id = placed(&config.id);
            for member in &mut config.extras.compound {
                if ids.contains(member.as_str()) {
                    *member = placed(member);
                }
            }
            let dir = config.cwd.take().map_or_else(|| root.to_path_buf(), |cwd| root.join(cwd.into_path_buf()));
            config.cwd = Some(ide_core::IpcPath(dir));
            // Run and Debug resolve `.env` files against the window's project, which in a
            // multi-folder workspace is OmniTerm's container folder: name `root`'s files instead.
            for file in &mut config.extras.env_files {
                *file = ide_core::ipc_path::to_ipc(&root.join(&*file));
            }
            config
        })
        .collect()
}

/// The runnable launch configurations of each folder in `roots` that has a readable
/// `.vscode/launch.json`, in the order given; a folder listed twice counts once and folders with
/// nothing runnable are left out. `env` resolves `${env:NAME}` and `${userHome}`.
pub fn launch_profiles(roots: &[PathBuf], env: &BTreeMap<String, String>) -> Vec<LaunchProfiles> {
    let mut seen = HashSet::new();
    roots
        .iter()
        .filter(|root| root.is_absolute() && root.is_dir() && seen.insert(folder_key(root)))
        .filter_map(|root| {
            let found = import(root, RunImportSource::Vscode, &[], env).ok()?;
            let configs = place(root, found.imported.into_iter().map(|c| c.config).collect());
            if configs.is_empty() {
                return None;
            }
            let name = root.file_name().map_or_else(|| root.to_string_lossy(), |n| n.to_string_lossy()).into_owned();
            Some(LaunchProfiles { root: root.to_string_lossy().into_owned(), name, configs })
        })
        .collect()
}

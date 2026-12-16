//! Explicit workspaces reference project folders without changing them.
//! Attachments are private database records; legacy files remain untouched.
use ide_core::workspace_state;
use ide_core::{IdeError, IdeResult};
use serde::{Deserialize, Serialize};
use specta::Type;
use std::path::{Path, PathBuf};

pub const FILE: &str = ".omniterm/workspace.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub version: u32,
    pub name: String,
    #[serde(serialize_with = "serialize_projects")]
    #[specta(type = Vec<String>)]
    pub projects: Vec<PathBuf>,
}

fn serialize_projects<S: serde::Serializer>(projects: &[PathBuf], serializer: S) -> Result<S::Ok, S::Error> {
    projects.iter().map(|path| ide_core::ipc_path::to_ipc(path)).collect::<Vec<_>>().serialize(serializer)
}

impl Workspace {
    pub fn is_container(&self, root: &Path) -> bool {
        self.projects.first().is_none_or(|p| p != root)
    }

    pub fn display_name(&self, root: &Path, primary: &str) -> String {
        if self.is_container(root) {
            return self.name.clone();
        }
        match self.projects.get(1) {
            Some(other) => format!(
                "{primary}, {}{}",
                other.file_name().unwrap_or_default().to_string_lossy(),
                if self.projects.len() > 2 { "..." } else { "" }
            ),
            None => primary.to_owned(),
        }
    }

    pub fn load(root: &Path) -> IdeResult<Option<Self>> {
        let Some(bytes) = workspace_state::load(root, FILE)? else { return Ok(None) };
        if bytes.is_empty() && workspace_state::get(root, FILE)?.is_some() {
            return Ok(None);
        }
        let mut workspace: Self =
            serde_json::from_slice(&bytes).map_err(|e| IdeError::invalid(format!("Invalid workspace: {e}")))?;
        if workspace.version != 1 {
            return Err(IdeError::invalid("Unsupported workspace version"));
        }
        workspace.name = valid_name(&workspace.name)?;
        workspace.projects = normalize_projects(root, workspace.projects)?;
        Ok(Some(workspace))
    }

    pub fn save(root: &Path, name: &str, projects: Vec<PathBuf>, create: bool) -> IdeResult<Self> {
        Self::write(root, name, projects, create, false)
    }

    /// Creates private attachment metadata in an existing primary project.
    pub fn attach(root: &Path, name: &str, projects: Vec<PathBuf>) -> IdeResult<Self> {
        Self::write(root, name, projects, true, true)
    }

    fn write(root: &Path, name: &str, projects: Vec<PathBuf>, create: bool, attach: bool) -> IdeResult<Self> {
        let name = valid_name(name)?;
        let root = destination(root)?;
        let previous = Self::load(&root)?;
        if create && previous.is_some() {
            return Err(IdeError::invalid("This folder already contains a workspace"));
        }
        if !create && previous.is_none() {
            return Err(IdeError::invalid("This folder is not a workspace"));
        }
        let projects = normalize_projects(&root, projects)?;
        if !attach
            && previous.as_ref().is_none_or(|w| w.is_container(&root))
            && projects.iter().any(|p| root.starts_with(p))
        {
            return Err(IdeError::invalid("Store the workspace outside its linked project folders"));
        }
        if attach && projects.first() != Some(&root) {
            return Err(IdeError::invalid("The primary project must be the first attached folder"));
        }
        for path in &projects {
            if !path.is_dir() && !previous.as_ref().is_some_and(|w| w.projects.contains(path)) {
                return Err(IdeError::invalid(format!("Project folder does not exist: {}", path.display())));
            }
        }
        if previous.as_ref().is_some_and(|w| !w.is_container(&root)) && projects.first() != Some(&root) {
            return Err(IdeError::invalid("The primary project cannot be detached"));
        }
        std::fs::create_dir_all(&root)?;
        let workspace = Self { version: 1, name, projects };
        let bytes = serde_json::to_vec_pretty(&workspace).map_err(|e| IdeError::internal(e.to_string()))?;
        workspace_state::put(&root, FILE, &bytes, create)?;
        Ok(workspace)
    }
}

fn destination(path: &Path) -> IdeResult<PathBuf> {
    if !path.is_absolute() {
        return Err(IdeError::invalid("Choose an absolute workspace location"));
    }
    if path.exists() {
        return Ok(dunce::canonicalize(path)?);
    }
    let parent = path.parent().ok_or_else(|| IdeError::invalid("Invalid workspace location"))?;
    let name = path.file_name().ok_or_else(|| IdeError::invalid("Invalid workspace location"))?;
    Ok(destination(parent)?.join(name))
}

fn valid_name(name: &str) -> IdeResult<String> {
    let name = name.trim();
    if name.is_empty() || name.contains(['\n', '\r']) {
        return Err(IdeError::invalid("Enter a workspace name"));
    }
    Ok(name.to_owned())
}

fn normalize_projects(root: &Path, projects: Vec<PathBuf>) -> IdeResult<Vec<PathBuf>> {
    let mut result = Vec::new();
    for path in projects {
        let path = if path.is_absolute() { path } else { root.join(path) };
        let path = match dunce::canonicalize(&path) {
            Ok(path) if path.is_dir() => path,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => path,
            _ => return Err(IdeError::invalid(format!("Project folder does not exist: {}", path.display()))),
        };
        if path != root
            && let Some(bytes) = workspace_state::load(&path, FILE)?
            && !bytes.is_empty()
        {
            let mut nested: Workspace =
                serde_json::from_slice(&bytes).map_err(|e| IdeError::invalid(format!("Invalid workspace: {e}")))?;
            let primary = nested.projects.first().map(|p| if p.is_absolute() { p.clone() } else { path.join(p) });
            if let Some(primary) = primary.and_then(|p| dunce::canonicalize(p).ok()) {
                nested.projects[0] = primary;
            }
            if nested.is_container(&path) {
                return Err(IdeError::invalid("Add project folders instead of nesting workspaces"));
            }
        }
        if !result.contains(&path) {
            result.push(path);
        }
    }
    if result.iter().enumerate().any(|(i, p)| (p == root && i != 0) || (p != root && root.starts_with(p))) {
        return Err(IdeError::invalid("Store the workspace outside its linked project folders"));
    }
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn attachment_updates_do_not_touch_legacy_files_or_ignore_rules() {
        let tmp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(tmp.path()).unwrap();
        let project = root.join("project");
        std::fs::create_dir(&project).unwrap();
        let legacy = root.join(FILE);
        std::fs::create_dir_all(legacy.parent().unwrap()).unwrap();
        let initial =
            serde_json::to_vec(&Workspace { version: 1, name: "Legacy".into(), projects: vec![root.clone()] }).unwrap();
        std::fs::write(&legacy, &initial).unwrap();
        std::fs::write(root.join(".gitignore"), "personal-rule").unwrap();
        assert_eq!(Workspace::load(&root).unwrap().unwrap().name, "Legacy");
        let saved = Workspace::save(&root, "Updated", vec![root.clone(), project], false).unwrap();
        assert_eq!(Workspace::load(&root).unwrap(), Some(saved));
        workspace_state::put(&root, FILE, &[], false).unwrap();
        assert!(Workspace::load(&root).unwrap().is_none());
        Workspace::attach(&root, "New", vec![root.clone()]).unwrap();
        assert_eq!(std::fs::read(legacy).unwrap(), initial);
        assert_eq!(std::fs::read_to_string(root.join(".gitignore")).unwrap(), "personal-rule");
        assert!(!root.join(".omniterm/.gitignore").exists());
    }

    #[test]
    fn update_cannot_turn_a_container_into_an_attachment() {
        let tmp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(tmp.path()).unwrap();
        Workspace::save(&root, "Container", vec![], true).unwrap();
        let before = workspace_state::get(&root, FILE).unwrap().unwrap();
        assert!(Workspace::save(&root, "Attached", vec![root.clone()], false).is_err());
        assert_eq!(workspace_state::get(&root, FILE).unwrap().unwrap(), before);
    }

    #[test]
    fn create_workspace_refuses_a_location_equal_to_any_member() {
        let tmp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(tmp.path()).unwrap();
        let other = root.join("other");
        std::fs::create_dir(&other).unwrap();
        for projects in [vec![root.clone(), other.clone()], vec![other, root.clone()]] {
            let error = Workspace::save(&root, "Invalid", projects, true).unwrap_err();
            assert_eq!(error.message, "Store the workspace outside its linked project folders");
            assert!(!root.join(FILE).exists());
        }
    }

    #[test]
    fn attachments_keep_the_primary_and_allow_attached_folders() {
        let tmp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(tmp.path()).unwrap();
        let a = root.join("a");
        let b = root.join("b");
        let c = root.join("c");
        for path in [&a, &b, &c] {
            std::fs::create_dir(path).unwrap();
        }
        let nested = Workspace::attach(&b, "B", vec![b.clone(), c.clone()]).unwrap();
        assert!(!nested.is_container(&b));
        let saved = Workspace::attach(&a, "A", vec![a.clone(), b.clone()]).unwrap();
        assert_eq!(Workspace::load(&a).unwrap(), Some(saved.clone()));
        assert_eq!(saved.display_name(&a, "Primary"), "Primary, b");
        assert!(Workspace::save(&a, "A", vec![b.clone()], false).is_err());
        let saved = Workspace::save(&a, "A", vec![a.clone(), b, c], false).unwrap();
        assert_eq!(saved.display_name(&a, "Primary"), "Primary, b...");
        let container = root.join("container");
        Workspace::save(&container, "Container", vec![], true).unwrap();
        assert!(Workspace::save(&a, "A", vec![a.clone(), container], false).is_err());
        assert!(Workspace::save(&a, "A", vec![root.clone()], false).is_err());
        assert!(Workspace::save(&root.join("other"), "Other", vec![a, root], true).is_err());
    }

    #[test]
    fn round_trip_deduplicates_projects_without_changing_them() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tmp.path().join("project");
        std::fs::create_dir(&project).unwrap();
        let root = tmp.path().join("workspace");
        let saved = Workspace::save(&root, " Full stack ", vec![project.clone(), project.clone()], true).unwrap();
        assert_eq!(saved.projects.len(), 1);
        assert_eq!(Workspace::load(&root).unwrap(), Some(saved));
        assert!(!project.join(".omniterm").exists());
        assert!(Workspace::save(&root, "Other", vec![], true).is_err());
        assert_eq!(Workspace::load(&root).unwrap().unwrap().name, "Full stack");
    }

    #[test]
    fn invalid_update_leaves_manifest_intact_and_missing_projects_can_reopen() {
        let tmp = tempfile::tempdir().unwrap();
        let project = tmp.path().join("project");
        std::fs::create_dir(&project).unwrap();
        let root = tmp.path().join("workspace");
        Workspace::save(&root, "Workspace", vec![project.clone()], true).unwrap();
        let before = workspace_state::get(&root, FILE).unwrap().unwrap();
        assert!(Workspace::save(&root, "Changed", vec![tmp.path().join("missing")], false).is_err());
        assert_eq!(workspace_state::get(&root, FILE).unwrap().unwrap(), before);
        std::fs::remove_dir(project).unwrap();
        assert_eq!(Workspace::load(&root).unwrap().unwrap().projects.len(), 1);
        let missing = Workspace::load(&root).unwrap().unwrap().projects;
        Workspace::save(&root, "Renamed", missing, false).unwrap();
    }

    #[test]
    fn invalid_location_does_not_create_a_folder_inside_a_project() {
        let tmp = tempfile::tempdir().unwrap();
        let project = dunce::canonicalize(tmp.path()).unwrap();
        let root = project.join("workspace");
        assert!(Workspace::save(&root, "Invalid", vec![project], true).is_err());
        assert!(!root.exists());
    }
}

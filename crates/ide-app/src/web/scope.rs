//! The paths a browser may name: inside the open project's folders (and its chats' worktrees),
//! judged after links and `..`, for files that exist and ones about to.

use ide_core::error::ErrorKind;
use ide_core::{IdeError, IdeResult};
use ide_host::Project;
use ide_workspace::workspace::{FILE, Workspace};
use std::path::{Component, Path, PathBuf};

pub(super) struct Scope {
    /// The project folder and its linked folders.
    project: Vec<PathBuf>,
    /// Those and the worktrees of the project's chats, resolved.
    folders: Vec<PathBuf>,
}

fn refused(message: impl Into<String>) -> IdeError {
    IdeError::new(ErrorKind::PermissionDenied, message)
}

fn outside(path: &Path) -> IdeError {
    refused(format!("{} is outside the open project", path.display()))
}

/// The linked folders, from the app's private record only: the older record inside the project
/// folder is a file a browser could write to widen what it reaches.
fn linked(root: &Path) -> Vec<PathBuf> {
    let record = ide_core::workspace_state::get(root, FILE).ok().flatten();
    let workspace = record.and_then(|bytes| serde_json::from_slice::<Workspace>(&bytes).ok());
    workspace.map(|w| w.projects.into_iter().map(|p| root.join(p)).collect()).unwrap_or_default()
}

/// Case-insensitive where the file system usually is; only used to refuse early.
fn starts_with(path: &Path, folder: &Path) -> bool {
    let fold = |c: Component<'_>| {
        let name = c.as_os_str().to_string_lossy();
        if cfg!(windows) { name.to_lowercase() } else { name.into_owned() }
    };
    let mut path = path.components();
    folder.components().all(|part| path.next().is_some_and(|own| fold(own) == fold(part)))
}

impl Scope {
    pub(super) fn of(project: &Project) -> IdeResult<Self> {
        if project.light {
            return Err(refused("Open a project to work with its files from a browser"));
        }
        let mut folders = vec![project.root.clone()];
        folders.extend(linked(&project.root));
        Ok(Self::new(folders, project.agents.worktree_folders()))
    }

    pub(super) fn new(project: Vec<PathBuf>, worktrees: Vec<PathBuf>) -> Self {
        let resolved = |folders: &[PathBuf]| -> Vec<PathBuf> {
            folders.iter().filter_map(|f| dunce::canonicalize(f).ok()).collect()
        };
        let project = resolved(&project);
        let folders = project.iter().cloned().chain(resolved(&worktrees)).collect();
        Self { project, folders }
    }

    /// Where `path` really is, when that is inside one of the folders.
    fn resolve(&self, path: &Path) -> Option<PathBuf> {
        let path = dunce::simplified(path);
        // Before touching the disk: looking at a network path alone signs in to its server.
        if !path.is_absolute() || !self.folders.iter().any(|folder| starts_with(path, folder)) {
            return None;
        }
        for part in path.components() {
            match part {
                Component::ParentDir | Component::CurDir => return None,
                // Alternate data streams, and names Windows silently trims to another one.
                Component::Normal(name) if cfg!(windows) => {
                    let name = name.to_string_lossy();
                    if name.contains(':') || name.ends_with(['.', ' ']) {
                        return None;
                    }
                }
                _ => {}
            }
        }
        let mut existing = path;
        let mut rest = Vec::new();
        while let Err(error) = existing.symlink_metadata() {
            if error.kind() != std::io::ErrorKind::NotFound {
                return None;
            }
            rest.push(existing.file_name()?);
            existing = existing.parent()?;
        }
        // A link whose target is missing fails here.
        let mut resolved = dunce::canonicalize(existing).ok()?;
        resolved.extend(rest.into_iter().rev());
        self.folders.iter().any(|folder| resolved.starts_with(folder)).then_some(resolved)
    }

    /// A file or folder a browser may read, or write the content of.
    pub(super) fn read(&self, path: &Path) -> IdeResult<PathBuf> {
        self.resolve(path).ok_or_else(|| outside(path))
    }

    /// One it may also create, move or delete: not one of the folders themselves.
    pub(super) fn change(&self, path: &Path) -> IdeResult<()> {
        let resolved = self.read(path)?;
        if self.folders.contains(&resolved) {
            return Err(refused("A project folder itself can only be changed on the desktop"));
        }
        Ok(())
    }

    /// The project folder or a linked one, for a chat to start in.
    pub(super) fn project_folder(&self, path: &Path) -> IdeResult<()> {
        let resolved = self.read(path)?;
        if !self.project.contains(&resolved) {
            return Err(refused("Choose the project folder or a linked folder"));
        }
        Ok(())
    }

    /// Copying follows links, so a folder that holds any is left to the desktop.
    pub(super) fn no_links(path: &Path) -> IdeResult<()> {
        let kind = path.symlink_metadata()?.file_type();
        let linked = || refused(format!("{} holds links: copy it on the desktop", path.display()));
        if kind.is_symlink() {
            // A linked file was judged by where it points.
            return if path.metadata()?.is_file() { Ok(()) } else { Err(linked()) };
        }
        if kind.is_dir() {
            for entry in std::fs::read_dir(path)? {
                let entry = entry?;
                if entry.file_type()?.is_symlink() {
                    return Err(linked());
                }
                if entry.file_type()?.is_dir() {
                    Self::no_links(&entry.path())?;
                }
            }
        }
        Ok(())
    }
}

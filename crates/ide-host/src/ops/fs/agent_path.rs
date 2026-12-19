use ide_core::IpcPath;
use ide_vfs::EntryKind;
use std::path::{Component, Path, PathBuf, Prefix};

/// A transcript is untrusted, but a path it names may be any local file or folder
/// the user can read. Refuse network shares, device names and NTFS streams, and
/// any link that would make Windows contact another host. Return the canonical
/// target, never the possibly symlinked input, to the UI.
pub(super) fn resolve(cwd: &Path, path: &Path) -> Option<(IpcPath, EntryKind)> {
    if !cwd.is_absolute() || !path.is_absolute() {
        return None;
    }
    let path = local_path(path)?;
    #[cfg(windows)]
    reject_redirects(&path, 8)?;
    let real = dunce::canonicalize(&path).ok()?;
    // Never redirect a click via a lossy UTF-8 replacement in the IPC path.
    real.to_str()?;
    let meta = std::fs::symlink_metadata(&real).ok()?;
    let kind = if meta.is_dir() {
        EntryKind::Dir
    } else if meta.is_file() {
        EntryKind::File
    } else {
        return None;
    };
    Some((real.into(), kind))
}

/// `path` with `.` and `..` applied, on a local drive or the Unix root. Rejects
/// UNC and device namespaces, and `..` above the root.
fn local_path(path: &Path) -> Option<PathBuf> {
    let mut out = PathBuf::new();
    let mut depth = 0usize;
    for part in path.components() {
        match part {
            Component::Prefix(prefix) => match prefix.kind() {
                Prefix::Disk(_) | Prefix::VerbatimDisk(_) => out.push(part),
                _ => return None,
            },
            Component::RootDir => out.push(part),
            Component::CurDir => {}
            Component::ParentDir => {
                depth = depth.checked_sub(1)?;
                out.pop();
            }
            Component::Normal(name) => {
                depth += 1;
                out.push(name);
            }
        }
    }
    Some(out)
}

/// Windows may contact a remote host while following a symlink or junction.
/// Inspect each component without following it, and follow a link's target
/// (at most `hops` deep) only while it stays on a local drive. Other reparse
/// points, such as cloud-file placeholders, do not redirect and are allowed.
#[cfg(windows)]
fn reject_redirects(path: &Path, hops: u8) -> Option<()> {
    use std::os::windows::fs::MetadataExt;
    use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;

    let mut current = PathBuf::new();
    for part in path.components() {
        current.push(part);
        let Component::Normal(name) = part else { continue };
        let name = name.to_str()?;
        if name.contains(':') || ide_plugin::is_windows_device_name(name) {
            return None;
        }
        let meta = std::fs::symlink_metadata(&current).ok()?;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0 {
            continue;
        }
        if let Ok(target) = std::fs::read_link(&current) {
            let target = if target.is_absolute() { target } else { current.parent()?.join(target) };
            reject_redirects(&local_path(&target)?, hops.checked_sub(1)?)?;
        }
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn distinguishes_folders_from_files_and_returns_canonical_paths() {
        let temp = tempfile::tempdir().unwrap();
        let cwd = dunce::canonicalize(temp.path()).unwrap();
        let dir = cwd.join("Việt Nam");
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join("video 1.mp4"), b"").unwrap();
        assert!(matches!(resolve(&cwd, &dir), Some((_, EntryKind::Dir))));
        let file = dir.join("../Việt Nam/video 1.mp4");
        let (path, kind) = resolve(&cwd, &file).unwrap();
        assert!(matches!(kind, EntryKind::File));
        assert_eq!(path.0, dunce::canonicalize(file).unwrap());
    }

    #[test]
    fn opens_any_local_path_but_not_missing_relative_or_above_the_root() {
        let temp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(temp.path()).unwrap();
        let cwd = root.join("repo");
        fs::create_dir(&cwd).unwrap();
        fs::create_dir(root.join("repo-other")).unwrap();
        fs::write(root.join("repo-other/notes.md"), b"").unwrap();
        let (path, kind) = resolve(&cwd, &root.join("repo-other/notes.md")).unwrap();
        assert!(matches!(kind, EntryKind::File));
        assert_eq!(path.0, root.join("repo-other/notes.md"));
        assert!(matches!(resolve(&cwd, &cwd.join("../repo-other")), Some((_, EntryKind::Dir))));
        assert!(matches!(resolve(&cwd, &cwd.join("../repo")), Some((_, EntryKind::Dir))));
        let above = cwd.ancestors().last().unwrap().join("..");
        for path in [cwd.join("missing"), "relative".into(), above] {
            assert!(resolve(&cwd, &path).is_none(), "{path:?}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn follows_symlinks_to_real_paths_but_never_opens_special_files() {
        use std::os::unix::fs::symlink;
        let temp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(temp.path()).unwrap();
        let cwd = root.join("repo");
        fs::create_dir(&cwd).unwrap();
        symlink(&root, cwd.join("up")).unwrap();
        let (path, _) = resolve(&cwd, &cwd.join("up")).unwrap();
        assert_eq!(path.0, root);
        assert!(resolve(Path::new("/dev"), Path::new("/dev/null")).is_none());
    }

    #[cfg(windows)]
    #[test]
    fn rejects_network_devices_and_alternate_streams() {
        let temp = tempfile::tempdir().unwrap();
        let cwd = dunce::canonicalize(temp.path()).unwrap();
        for path in [cwd.join("NUL"), cwd.join("file.txt:stream"), r"\\outside\share\doc".into()] {
            assert!(resolve(&cwd, &path).is_none());
        }
    }
}

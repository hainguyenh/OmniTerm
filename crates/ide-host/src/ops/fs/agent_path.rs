use ide_core::IpcPath;
use ide_vfs::EntryKind;
use std::path::{Component, Path};

/// A transcript is untrusted. Reject lexical escapes before touching a candidate,
/// then use the plugin sandbox's device/stream and canonical containment checks.
/// Return the canonical target, never the possibly symlinked input, to the UI.
pub(super) fn resolve(cwd: &Path, path: &Path) -> Option<(IpcPath, EntryKind)> {
    if !cwd.is_absolute() || !path.is_absolute() {
        return None;
    }
    let mut depth = 0;
    for segment in path.strip_prefix(cwd).ok()?.components() {
        match segment {
            Component::Normal(_) => depth += 1,
            Component::ParentDir if depth > 0 => depth -= 1,
            Component::CurDir => {}
            _ => return None,
        }
    }
    #[cfg(windows)]
    reject_redirects(cwd, path)?;
    let real = ide_plugin::resolve_in_root(cwd, path.to_str()?).ok()?;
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

/// Windows may contact a remote host while canonicalizing a junction. Inspect
/// each component without following reparse points, even when the text is local.
#[cfg(windows)]
fn reject_redirects(cwd: &Path, path: &Path) -> Option<()> {
    use std::os::windows::fs::MetadataExt;
    use windows_sys::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;

    let mut current = cwd.to_owned();
    for part in path.strip_prefix(cwd).ok()?.components() {
        current.push(part);
        if let Component::Normal(name) = part {
            let name = name.to_str()?;
            if name.contains(':') || ide_plugin::is_windows_device_name(name) {
                return None;
            }
            let meta = std::fs::symlink_metadata(&current).ok()?;
            if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
                return None;
            }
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
    fn rejects_missing_outside_and_leave_then_reenter_paths() {
        let temp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(temp.path()).unwrap();
        let cwd = root.join("repo");
        fs::create_dir(&cwd).unwrap();
        fs::create_dir(root.join("repo-other")).unwrap();
        for path in [cwd.join("missing"), root.join("repo-other"), cwd.join("../repo"), "relative".into()] {
            assert!(resolve(&cwd, &path).is_none());
        }
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_cannot_escape_or_open_special_files() {
        use std::os::unix::fs::symlink;
        let temp = tempfile::tempdir().unwrap();
        let root = dunce::canonicalize(temp.path()).unwrap();
        let cwd = root.join("repo");
        fs::create_dir(&cwd).unwrap();
        symlink(&root, cwd.join("escape")).unwrap();
        assert!(resolve(&cwd, &cwd.join("escape")).is_none());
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

//! Open only a direct settings.json in a real profile. Keep the checked parent
//! pinned across the file operation, including when importing a nested profile.
use std::{fs::File, io, path::Path};

#[cfg(unix)]
pub(super) struct Directory(File);

#[cfg(unix)]
impl Directory {
    pub(super) fn open(home: &Path, dir: &Path) -> io::Result<Self> {
        use rustix::fs::{self, Mode, OFlags};
        let flags = OFlags::RDONLY | OFlags::DIRECTORY | OFlags::NOFOLLOW | OFlags::CLOEXEC;
        let mut handle = fs::open(home, flags, Mode::empty())?;
        for component in dir.strip_prefix(home).map_err(io::Error::other)?.components() {
            let std::path::Component::Normal(name) = component else {
                return Err(io::ErrorKind::InvalidInput.into());
            };
            handle = fs::openat(handle, name, flags, Mode::empty())?;
        }
        Ok(Self(handle.into()))
    }

    pub(super) fn matches(&self, dir: &Path) -> bool {
        use std::os::unix::fs::MetadataExt;
        let (Ok(open), Ok(current)) = (self.0.metadata(), dir.symlink_metadata()) else { return false };
        current.is_dir() && open.dev() == current.dev() && open.ino() == current.ino()
    }

    pub(super) fn settings(&self, create: bool) -> io::Result<File> {
        use rustix::fs::{self, Mode, OFlags};
        let flags =
            if create { OFlags::WRONLY | OFlags::CREATE | OFlags::EXCL } else { OFlags::RDONLY | OFlags::NONBLOCK };
        Ok(fs::openat(&self.0, "settings.json", flags | OFlags::NOFOLLOW | OFlags::CLOEXEC, Mode::RUSR | Mode::WUSR)?
            .into())
    }
}

#[cfg(windows)]
pub(super) struct Directory {
    _guards: Vec<File>,
    dir: std::path::PathBuf,
}

#[cfg(windows)]
impl Directory {
    pub(super) fn open(home: &Path, dir: &Path) -> io::Result<Self> {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::{
            FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_READ_ATTRIBUTES, FILE_SHARE_READ,
            FILE_SHARE_WRITE,
        };
        let mut guards = Vec::new();
        let mut path = home.to_owned();
        let mut lock = |path: &Path| -> io::Result<()> {
            let file = File::options()
                .access_mode(FILE_READ_ATTRIBUTES)
                .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
                .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
                .open(path)?;
            let metadata = file.metadata()?;
            if !metadata.is_dir() || !super::direct(&metadata) {
                return Err(io::ErrorKind::InvalidInput.into());
            }
            guards.push(file);
            Ok(())
        };
        lock(home)?;
        for component in dir.strip_prefix(home).map_err(io::Error::other)?.components() {
            let std::path::Component::Normal(name) = component else {
                return Err(io::ErrorKind::InvalidInput.into());
            };
            path.push(name);
            lock(&path)?;
        }
        Ok(Self { _guards: guards, dir: path })
    }

    pub(super) fn matches(&self, dir: &Path) -> bool {
        self.dir == dir && dir.symlink_metadata().is_ok_and(|m| m.is_dir() && super::direct(&m))
    }

    pub(super) fn settings(&self, create: bool) -> io::Result<File> {
        use std::os::windows::fs::OpenOptionsExt;
        use windows_sys::Win32::Storage::FileSystem::FILE_FLAG_OPEN_REPARSE_POINT;
        File::options()
            .read(!create)
            .write(create)
            .create_new(create)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
            .open(self.dir.join("settings.json"))
    }
}

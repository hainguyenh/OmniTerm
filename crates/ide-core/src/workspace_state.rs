//! Private per-folder records. Project files are legacy inputs, never write targets.
use crate::{IdeError, IdeResult};
use redb::{Database, DatabaseError, ReadableDatabase, ReadableTable, TableDefinition, TableError};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const RECORDS: TableDefinition<&str, &[u8]> = TableDefinition::new("workspace_v1");
// Serialize open through drop: redb allows one handle per database.
static ACCESS: Mutex<()> = Mutex::new(());

fn failure(error: impl std::fmt::Display) -> IdeError {
    IdeError::internal(format!("Workspace storage: {error}"))
}

// The IDE host and Tauri shell have separate mutexes. A normal read can race
// another process's short-lived exclusive redb handle; don't retry I/O or format errors.
fn open_with_retry(mut open: impl FnMut() -> Result<Database, DatabaseError>) -> IdeResult<Database> {
    let deadline = Instant::now() + Duration::from_millis(250);
    loop {
        match open() {
            Err(DatabaseError::DatabaseAlreadyOpen) if Instant::now() < deadline => {
                std::thread::sleep(Duration::from_millis(10));
            }
            result => return result.map_err(failure),
        }
    }
}

pub fn directory(root: &Path) -> IdeResult<PathBuf> {
    let root = dunce::canonicalize(root).unwrap_or_else(|_| root.to_owned());
    if !root.is_absolute() {
        return Err(IdeError::invalid("Expected an absolute workspace folder"));
    }
    let key = blake3::hash(root.as_os_str().as_encoded_bytes()).to_hex();
    let base = dirs::data_dir().ok_or_else(|| failure("no application data directory"))?;
    Ok(base.join("com.omniterm.app").join("workspace-state").join(key.as_str()))
}

/// Private files can include environment variables, so restrict access at directory creation.
pub fn prepare_directory(root: &Path) -> IdeResult<PathBuf> {
    let dir = directory(root)?;
    let mut builder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.recursive(true).create(&dir)?;
    Ok(dir)
}

pub fn get(root: &Path, key: &str) -> IdeResult<Option<Vec<u8>>> {
    let path = directory(root)?.join("metadata.redb");
    let _guard = ACCESS.lock().map_err(failure)?;
    if !path.try_exists()? {
        return Ok(None);
    }
    let db = open_with_retry(|| Database::open(&path))?;
    let tx = db.begin_read().map_err(failure)?;
    let table = match tx.open_table(RECORDS) {
        Ok(t) => t,
        Err(TableError::TableDoesNotExist(_)) => return Ok(None),
        Err(e) => return Err(failure(e)),
    };
    Ok(table.get(key).map_err(failure)?.map(|record| record.value().to_vec()))
}

/// Read the old file until the first local save, without rewriting or deleting it.
pub fn load(root: &Path, key: &str) -> IdeResult<Option<Vec<u8>>> {
    if !key.starts_with(".omniterm/")
        || !Path::new(&key[".omniterm/".len()..]).components().all(|c| matches!(c, std::path::Component::Normal(_)))
    {
        return Err(IdeError::invalid("Expected a private metadata filename"));
    }
    if let Some(bytes) = get(root, key)? {
        return Ok(Some(bytes));
    }
    match std::fs::read(root.join(key)) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.into()),
    }
}

pub fn put(root: &Path, key: &str, data: &[u8], create_only: bool) -> IdeResult<()> {
    let dir = prepare_directory(root)?;
    let _guard = ACCESS.lock().map_err(failure)?;
    let db = open_with_retry(|| Database::create(dir.join("metadata.redb")))?;
    let tx = db.begin_write().map_err(failure)?;
    {
        let mut table = tx.open_table(RECORDS).map_err(failure)?;
        if create_only && table.get(key).map_err(failure)?.is_some_and(|r| !r.value().is_empty()) {
            return Err(IdeError::invalid("Workspace already exists"));
        }
        table.insert(key, data).map_err(failure)?;
    }
    tx.commit().map_err(failure)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_exclusive_workspace_handle_can_be_released_during_retry() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("metadata.redb");
        let mut held = Some(Database::create(&path).unwrap());
        let mut attempts = 0;
        let db = open_with_retry(|| {
            attempts += 1;
            let result = Database::open(&path);
            // Release the real lock only after the first competing open.
            drop(held.take());
            result
        }).unwrap();
        assert_eq!(attempts, 2);
        drop(db);
    }

    #[test]
    fn persistent_contention_reports_an_error_instead_of_waiting_forever() {
        let mut attempts = 0;
        let result = open_with_retry(|| {
            attempts += 1;
            Err(DatabaseError::DatabaseAlreadyOpen)
        });
        assert!(result.is_err());
        assert!(attempts > 1);
    }

    #[test]
    fn unrelated_database_errors_return_immediately() {
        let dir = tempfile::tempdir().unwrap();
        let mut attempts = 0;
        let result = open_with_retry(|| {
            attempts += 1;
            Database::open(dir.path().join("missing.redb"))
        });
        assert!(result.is_err());
        assert_eq!(attempts, 1);
    }
}

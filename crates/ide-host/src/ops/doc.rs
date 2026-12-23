use crate::Host;
use ide_core::error::ErrorKind;
use ide_core::{ChangeSet, DocId, IdeError, IdeResult};
use ide_workspace::DocumentInfo;
use std::path::{Path, PathBuf};

pub async fn open(host: &Host, window: &str, path: PathBuf) -> IdeResult<DocumentInfo> {
    let project = host.project(window)?;
    host.blocking(move || {
        let info = project.documents.open(&path)?;
        project.index.mark_recent(&path);
        if let Some(dir) = path.parent().filter(|_| project.light) {
            project.watch_light_dir(dir);
        }
        Ok(info)
    })
    .await
}

pub fn close(host: &Host, window: &str, doc: DocId) -> IdeResult<()> {
    host.project(window)?.documents.close(doc);
    Ok(())
}

/// Applies a CodeMirror change set; returns the new version (`outOfSync` when `base_version` is stale).
pub fn edit(host: &Host, window: &str, doc: DocId, base_version: u32, changes: ChangeSet) -> IdeResult<u32> {
    host.project(window)?.documents.edit(doc, base_version, changes)
}

pub async fn save(host: &Host, window: &str, doc: DocId) -> IdeResult<()> {
    let project = host.project(window)?;
    host.blocking(move || project.documents.save(doc)).await?;
    host.debugger.refresh_source_shadows(host.owner_window(window)).await
}

/// [`save`] for a client that may not have heard of a change on disk yet: refused when the file
/// no longer holds what the buffer was based on, so nothing is overwritten unseen.
pub async fn save_unchanged(host: &Host, window: &str, doc: DocId) -> IdeResult<()> {
    let project = host.project(window)?;
    host.blocking(move || {
        let info = project.documents.snapshot(doc)?;
        let path: &Path = info.path.as_ref();
        if info.dirty && !project.disk.is_current(doc, path, &info.text) {
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            let what = if path.exists() { "changed on disk" } else { "was deleted from disk" };
            return Err(IdeError::new(ErrorKind::OutOfSync, format!("{name} {what} since it was opened here.")));
        }
        Ok(())
    })
    .await?;
    save(host, window, doc).await
}

/// Saves over whatever the file holds now, also one deleted meanwhile, for a user who was told
/// about it and chose to. The version being replaced goes to Local History first.
pub async fn overwrite(host: &Host, window: &str, doc: DocId) -> IdeResult<()> {
    let project = host.project(window)?;
    host.blocking(move || {
        let history = &project.history;
        let keep = |path: &Path, text: &str| history.record_event(path, text, "Before overwrite from a browser");
        project.documents.overwrite(doc, keep)
    })
    .await?;
    host.debugger.refresh_source_shadows(host.owner_window(window)).await
}

/// Replaces the buffer with the file, dropping unsaved changes; Local History keeps them.
pub async fn reload(host: &Host, window: &str, doc: DocId) -> IdeResult<DocumentInfo> {
    let project = host.project(window)?;
    host.blocking(move || {
        let (path, _) = project.documents.identity(doc)?;
        let keep = |path: &Path, text: &str| {
            if let Err(e) = project.history.record_event(path, text, "Unsaved changes dropped by a reload") {
                tracing::warn!("local history: {e}");
            }
        };
        project.disk.reloaded(doc, &path, || project.documents.revert(doc, keep))?;
        project.documents.snapshot(doc)
    })
    .await
}

pub async fn save_all(host: &Host, window: &str) -> IdeResult<()> {
    let project = host.project(window)?;
    host.blocking(move || project.documents.save_all()).await?;
    host.debugger.refresh_source_shadows(host.owner_window(window)).await
}

/// Recovers external changes missed by the project's file watchers.
pub async fn sync_from_disk(host: &Host, window: &str) -> IdeResult<()> {
    let project = host.project(window)?;
    host.blocking(move || {
        if project.settings.effective().files.sync_on_focus {
            project.documents.sync_from_disk();
        }
        Ok(())
    })
    .await
}

pub async fn snapshot(host: &Host, window: &str, doc: DocId) -> IdeResult<DocumentInfo> {
    let project = host.project(window)?;
    host.blocking(move || project.documents.snapshot(doc)).await
}

mod commands;
pub use commands::*;

#[cfg(test)]
mod tests;

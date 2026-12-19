use super::{ExternalSession, ExternalSessionSource, mtime, short};
use std::io::Read;
use std::path::Path;
use uuid::Uuid;

/// The App and CLI keep separate local stores. Only read filenames and title annotations.
pub(crate) fn sessions(gemini: &Path) -> Vec<ExternalSession> {
    [("antigravity", ExternalSessionSource::Desktop), ("antigravity-cli", ExternalSessionSource::Cli)]
        .into_iter()
        .flat_map(|(dir, source)| {
            let root = gemini.join(dir);
            std::fs::read_dir(root.join("conversations")).into_iter().flatten().flatten().filter_map(move |entry| {
                if !entry.file_type().ok()?.is_file() {
                    return None;
                }
                let path = entry.path();
                if !matches!(path.extension()?.to_str()?, "db" | "pb") {
                    return None;
                }
                let id = Uuid::parse_str(path.file_stem()?.to_str()?).ok()?;
                let session_id = id.hyphenated().to_string();
                let annotation = root.join("annotations").join(format!("{session_id}.pbtxt"));
                let title = annotation_title(&annotation)
                    .unwrap_or_else(|| format!("Antigravity session {}", &session_id[..8]));
                Some(ExternalSession {
                    provider: "agy".into(),
                    source: Some(source),
                    session_id,
                    title,
                    cwd: None,
                    updated_ms: mtime(&path).max(mtime(&annotation)),
                    config_dir: None,
                })
            })
        })
        .collect()
}

fn annotation_title(path: &Path) -> Option<String> {
    let mut text = String::new();
    std::fs::File::open(path).ok()?.take(16 * 1024).read_to_string(&mut text).ok()?;
    let value = text.lines().find_map(|line| {
        let (key, value) = line.split_once(':')?;
        (key.trim() == "title").then_some(value.trim())
    })?;
    let title: String = serde_json::from_str(value).ok()?;
    (!title.trim().is_empty()).then(|| short(&title))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_both_stores_and_ignores_non_session_files() {
        let tmp = tempfile::tempdir().unwrap();
        let id = "3c587aa5-f234-4b1e-9d04-3a1f8c2b9e41";
        for (name, extension) in [("antigravity", "pb"), ("antigravity-cli", "db")] {
            let root = tmp.path().join(name);
            let conversations = root.join("conversations");
            std::fs::create_dir_all(&conversations).unwrap();
            std::fs::create_dir_all(root.join("annotations")).unwrap();
            std::fs::write(conversations.join(format!("{id}.{extension}")), b"fixture").unwrap();
            std::fs::write(conversations.join(format!("{id}.db-wal")), b"wal").unwrap();
            std::fs::write(conversations.join("not-a-session.db"), b"invalid").unwrap();
            std::fs::write(root.join("annotations").join(format!("{id}.pbtxt")), "title: \"A conversation\"\n")
                .unwrap();
        }
        let rows = sessions(tmp.path());
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].source, Some(ExternalSessionSource::Desktop));
        assert_eq!(rows[1].source, Some(ExternalSessionSource::Cli));
        assert!(rows.iter().all(|row| row.session_id == id && row.title == "A conversation"));
    }
}

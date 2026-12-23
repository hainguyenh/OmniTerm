//! The made-up project: its tree and documents, on real files in a temporary folder.
//!
//! A save is refused when the file no longer holds what the document was read from, as
//! `ide-host` does, so the browser's conflict handling has something real to work against.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};

use super::failure;

const README: &str =
    "# Demo project\n\nMade-up files for the Web Access browser test.\n\n- one\n- two\n";
const MAIN_RS: &str = "fn main() {\n    println!(\"hello from the demo\");\n}\n";
const NOTES: &str = "First line of the notes.\nSecond line of the notes.\n";

pub(super) fn write_project(root: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(root.join("src"))?;
    std::fs::write(root.join("README.md"), README)?;
    std::fs::write(root.join("src/main.rs"), MAIN_RS)?;
    std::fs::write(root.join("notes.txt"), NOTES)?;
    std::fs::write(
        root.join("a-rather-long-file-name-that-does-not-fit-a-phone-screen.txt"),
        "A long name.\n",
    )
}

struct Document {
    /// The path the browser knows it by.
    path: String,
    /// The file on this computer.
    file: PathBuf,
    text: String,
    /// The file's content when it was last read or written.
    disk: String,
    version: u32,
}

impl Document {
    fn read(path: &str, file: PathBuf) -> Result<Self, Value> {
        let text = std::fs::read_to_string(&file).map_err(|e| failure("io", &e.to_string()))?;
        Ok(Self {
            path: path.to_owned(),
            file,
            disk: text.clone(),
            text,
            version: 1,
        })
    }

    fn language(&self) -> &'static str {
        match self.path.rsplit_once('.').map(|(_, ext)| ext) {
            Some("rs") => "rust",
            Some("md") => "markdown",
            _ => "plaintext",
        }
    }

    fn info(&self, id: u64) -> Value {
        json!({
            "id": id,
            "path": self.path,
            "text": self.text,
            "version": self.version,
            "language": self.language(),
            "encoding": "UTF-8",
            "lineEnding": "lf",
            "readOnly": false,
            "dirty": self.text != self.disk,
        })
    }

    /// CodeMirror changes: UTF-16 offsets into the text before any of them.
    fn edit(&mut self, changes: &[Value]) {
        let mut units: Vec<u16> = self.text.encode_utf16().collect();
        for change in changes.iter().rev() {
            let at = |name| {
                let offset = change[name].as_u64().unwrap_or(0);
                usize::try_from(offset).map_or(units.len(), |o| o.min(units.len()))
            };
            let (from, to) = (at("from"), at("to"));
            let insert = change["insert"].as_str().unwrap_or("").encode_utf16();
            units.splice(from..to.max(from), insert);
        }
        self.text = String::from_utf16_lossy(&units);
        self.version += 1;
    }

    fn save(&mut self) -> Result<(), Value> {
        std::fs::write(&self.file, &self.text).map_err(|e| failure("io", &e.to_string()))?;
        self.disk.clone_from(&self.text);
        Ok(())
    }
}

#[derive(Default)]
pub(super) struct Files {
    /// The project's path as the browser sees it, and the folder that holds it.
    root: String,
    folder: PathBuf,
    documents: BTreeMap<u64, Document>,
    next: u64,
}

fn entry(folder: &str, path: &Path) -> Option<Value> {
    let meta = path.metadata().ok()?;
    let name = path.file_name()?.to_string_lossy().into_owned();
    Some(json!({
        "name": name,
        "path": format!("{folder}/{name}"),
        "kind": if meta.is_dir() { "dir" } else { "file" },
        "size": meta.len(),
        "mtimeMs": null,
        "ignored": false,
        "excluded": false,
        "hidden": name.starts_with('.'),
    }))
}

fn read_dir(path: &str, folder: &Path) -> Result<Value, Value> {
    let mut entries: Vec<Value> = std::fs::read_dir(folder)
        .map_err(|e| failure("notFound", &e.to_string()))?
        .filter_map(|found| entry(path, &found.ok()?.path()))
        .collect();
    entries.sort_by_key(|e| (e["kind"] != "dir", e["name"].to_string()));
    Ok(Value::Array(entries))
}

impl Files {
    pub(super) fn new(root: &str, folder: &Path) -> Self {
        Self {
            root: root.to_owned(),
            folder: folder.to_owned(),
            ..Self::default()
        }
    }

    /// The file behind a path of the project; nothing else is ever read or written.
    fn file(&self, path: &str) -> Option<PathBuf> {
        let rest = path.strip_prefix(&self.root)?;
        let inside = rest.is_empty() || rest.starts_with('/');
        (inside && !path.contains("..")).then(|| self.folder.join(rest.trim_start_matches('/')))
    }

    /// `None` for a command that is not about files.
    pub(super) fn run(&mut self, cmd: &str, args: &Value) -> Option<Result<Value, Value>> {
        let path = args["path"].as_str().unwrap_or("");
        let file = self.file(path);
        if !path.is_empty() && file.is_none() {
            return Some(Err(failure("permissionDenied", "outside the project")));
        }
        let file = file.unwrap_or_default();
        let outcome = match cmd {
            "fs_read_dir" => read_dir(path, &file),
            "fs_entry_kind" => Ok(match file.metadata() {
                Ok(meta) if meta.is_dir() => json!("dir"),
                Ok(_) => json!("file"),
                Err(_) => Value::Null,
            }),
            "doc_open" => Document::read(path, file).map(|document| {
                self.next += 1;
                let info = document.info(self.next);
                self.documents.insert(self.next, document);
                info
            }),
            "doc_close" => {
                self.documents.remove(&args["doc"].as_u64().unwrap_or(0));
                Ok(Value::Null)
            }
            "doc_sync_from_disk" | "doc_ui_mode" => Ok(Value::Null),
            "doc_edit"
            | "doc_save"
            | "doc_overwrite"
            | "doc_reload"
            | "doc_snapshot"
            | "doc_highlights"
            | "doc_folding"
            | "doc_outline"
            | "doc_selection_ranges" => self.document(cmd, args),
            _ => return None,
        };
        Some(outcome)
    }

    fn document(&mut self, cmd: &str, args: &Value) -> Result<Value, Value> {
        let id = args["doc"].as_u64().unwrap_or(0);
        let Some(document) = self.documents.get_mut(&id) else {
            return Err(failure("notFound", "the document is not open"));
        };
        match cmd {
            "doc_edit" => {
                if args["baseVersion"].as_u64() != Some(u64::from(document.version)) {
                    return Err(failure("outOfSync", "stale version"));
                }
                let changes = args["changes"]["changes"].as_array();
                document.edit(changes.map_or(&[], Vec::as_slice));
                Ok(json!(document.version))
            }
            "doc_save" => {
                let on_disk = std::fs::read_to_string(&document.file).unwrap_or_default();
                if on_disk != document.disk {
                    return Err(failure("outOfSync", "the file changed on disk"));
                }
                document.save().map(|()| Value::Null)
            }
            "doc_overwrite" => document.save().map(|()| Value::Null),
            "doc_reload" => {
                let version = document.version + 1;
                *document = Document::read(&document.path, document.file.clone())?;
                document.version = version;
                Ok(document.info(id))
            }
            "doc_snapshot" => Ok(document.info(id)),
            "doc_highlights" => Ok(json!({ "kinds": [], "data": [] })),
            _ => Ok(json!([])),
        }
    }
}

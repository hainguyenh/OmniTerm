//! The workbench's side of a browser (`ide_app::web`), behind a trait because only the real app has
//! the runtime it needs; tests stand in for it.

use std::sync::Arc;

use serde_json::Value;
use tauri::{AppHandle, Wry};
use web_server::Reply;

/// Sends a named event to one browser.
pub(crate) type EventSink = Arc<dyn Fn(&str, Value) + Send + Sync>;
/// Sends data to one of a browser's channels.
pub(crate) type ChannelSink = Arc<dyn Fn(u64, Value) + Send + Sync>;

pub(crate) trait IdeBridge: Send + Sync {
    /// The workbench commands a browser may run.
    fn commands(&self) -> Vec<&'static str>;
    fn connect(&self, label: &str, event: EventSink);
    fn disconnect(&self, label: &str);
    fn invoke(&self, label: String, cmd: String, args: Value, emit: ChannelSink) -> Reply;
}

pub(crate) struct DesktopIde(pub(crate) AppHandle<Wry>);

impl IdeBridge for DesktopIde {
    fn commands(&self) -> Vec<&'static str> {
        ide_app::web::commands()
    }

    fn connect(&self, label: &str, event: EventSink) {
        ide_app::web::connect(&self.0, label, event);
    }

    fn disconnect(&self, label: &str) {
        ide_app::web::disconnect(&self.0, label);
    }

    fn invoke(&self, label: String, cmd: String, args: Value, emit: ChannelSink) -> Reply {
        Box::pin(ide_app::web::invoke(self.0.clone(), label, cmd, args, emit))
    }
}

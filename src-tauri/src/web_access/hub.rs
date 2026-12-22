//! The connected browsers, and the terminals each one is watching.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};

use serde_json::Value;
use tauri::async_runtime::JoinHandle;
use web_server::Client;

use crate::pty_flow::OutputCredit;

/// One browser's stream of one session. Dropping it ends the stream and nothing else: the session
/// lives on in the daemon.
struct View {
    number: u64,
    credit: Arc<OutputCredit>,
    stream: Option<JoinHandle<()>>,
}

impl Drop for View {
    fn drop(&mut self) {
        self.credit.close();
        if let Some(stream) = &self.stream {
            stream.abort();
        }
    }
}

struct Browser {
    client: Client,
    views: HashMap<String, View>,
}

#[derive(Default)]
pub(crate) struct Hub {
    browsers: Mutex<HashMap<String, Browser>>,
    next_view: AtomicU64,
}

impl Hub {
    fn browsers(&self) -> MutexGuard<'_, HashMap<String, Browser>> {
        self.browsers.lock().unwrap_or_else(PoisonError::into_inner)
    }

    pub(crate) fn add(&self, client: Client) {
        let label = client.label().to_string();
        let browser = Browser {
            client,
            views: HashMap::new(),
        };
        self.browsers().insert(label, browser);
    }

    pub(crate) fn remove(&self, label: &str) {
        self.browsers().remove(label);
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.browsers().is_empty()
    }

    /// Tell every browser but `except`.
    pub(crate) fn event(&self, name: &str, payload: &Value, except: Option<&str>) {
        for (label, browser) in self.browsers().iter() {
            if Some(label.as_str()) != except {
                browser.client.event(name, payload.clone());
            }
        }
    }

    /// Start over this browser's view of session `id`, ending the one before it. Called in message
    /// order, so of two attaches the later one wins however long each takes. `None` once the
    /// browser is gone.
    pub(crate) fn claim(&self, label: &str, id: &str) -> Option<u64> {
        let number = self.next_view.fetch_add(1, Ordering::Relaxed);
        let mut browsers = self.browsers();
        let view = View {
            number,
            credit: Arc::new(OutputCredit::default()),
            stream: None,
        };
        browsers.get_mut(label)?.views.insert(id.to_string(), view);
        Some(number)
    }

    /// Run `start` for view `number` if it is still the current one. `start` must not block.
    pub(crate) fn start(
        &self,
        label: &str,
        id: &str,
        number: u64,
        start: impl FnOnce(Client, Arc<OutputCredit>) -> JoinHandle<()>,
    ) {
        let mut browsers = self.browsers();
        let Some(browser) = browsers.get_mut(label) else {
            return;
        };
        if let Some(view) = browser.views.get_mut(id).filter(|v| v.number == number) {
            view.stream = Some(start(browser.client.clone(), Arc::clone(&view.credit)));
        }
    }

    /// The browser wrote `bytes` of a session's output to its terminal.
    pub(crate) fn ack(&self, label: &str, id: &str, bytes: usize) {
        if let Some(view) = self.browsers().get(label).and_then(|b| b.views.get(id)) {
            view.credit.ack(bytes);
        }
    }

    #[cfg(test)]
    pub(crate) fn credit(&self, label: &str, id: &str) -> Option<Arc<OutputCredit>> {
        let browsers = self.browsers();
        Some(Arc::clone(&browsers.get(label)?.views.get(id)?.credit))
    }
}

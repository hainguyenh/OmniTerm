//! What only `account/rateLimits/read` tells: the reset credits left. It is read when a
//! session is ready and after limit updates, never on a turn's path. Read-only: nothing here
//! spends a reset (`account/rateLimitResetCredit/consume` is never sent).

use std::time::{Duration, Instant};

use ide_jsonrpc::{RpcError, codes};
use serde_json::{Value, json};

use super::{CodexShim, translate};

const EVERY: Duration = Duration::from_secs(60);
const WAIT: Duration = Duration::from_secs(20);

#[derive(Default)]
pub(super) struct AccountReads {
    last: Option<Instant>,
    /// This codex has no such method.
    unsupported: bool,
}

impl AccountReads {
    /// Whether to read now; counts as the read if so.
    pub(super) fn begin(&mut self, now: Instant) -> bool {
        let due = !self.unsupported && self.last.is_none_or(|at| now.saturating_duration_since(at) >= EVERY);
        if due {
            self.last = Some(now);
        }
        due
    }

    /// Only an unknown method ends the reads: an older codex answers with either code.
    pub(super) fn failed(&mut self, code: i64, message: &str) {
        self.unsupported |=
            code == codes::METHOD_NOT_FOUND || code == codes::INVALID_REQUEST && message.contains("unknown variant");
    }
}

impl CodexShim {
    /// Reads the account in the background and tells every session of its own.
    pub(super) fn read_account(&self) {
        let Some(shim) = self.me.upgrade() else { return };
        if !self.state.lock().account.begin(Instant::now()) {
            return;
        }
        self.runtime.spawn(async move {
            let params = json!({ "excludeResetCreditDetails": true });
            let read = shim.codex().request::<_, Value>("account/rateLimits/read", params, None);
            match tokio::time::timeout(WAIT, read).await {
                Ok(Ok(result)) => {
                    let Some(update) = translate::account(&result) else { return };
                    for session in shim.own_sessions() {
                        shim.emit(&session, update.clone());
                    }
                }
                Ok(Err(RpcError::Server { code, message, .. })) => shim.state.lock().account.failed(code, &message),
                _ => {}
            }
        });
    }
}

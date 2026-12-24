//! What the server asks of the app: its frontend files, its command list, and each call.

use std::sync::Arc;

use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use web_server::{Asset, Backend, Client, Hello, LoginTheme, Reply, SignInLock};

use super::{actions, assets, login_theme, table, IdeBridge, WebAccessState};

pub(crate) struct AppBackend<R: Runtime> {
    app: AppHandle<R>,
}

impl<R: Runtime> AppBackend<R> {
    pub(crate) fn new(app: AppHandle<R>) -> Self {
        Self { app }
    }

    fn ide(&self) -> Option<Arc<dyn IdeBridge>> {
        self.app
            .try_state::<WebAccessState>()
            .and_then(|state| state.ide.get().cloned())
    }
}

impl<R: Runtime> Backend for AppBackend<R> {
    fn asset(&self, path: &str) -> Option<Asset> {
        assets::from_app(&self.app, path)
    }

    fn info(&self) -> Hello {
        Hello {
            version: env!("CARGO_PKG_VERSION").to_string(),
            os: std::env::consts::OS.to_string(),
        }
    }

    fn login_theme(&self) -> Option<LoginTheme> {
        login_theme::of(&self.app)
    }

    fn sign_in_locked(&self, lock: SignInLock) {
        if let Err(error) = self.app.emit(super::LOCKED_EVENT, lock) {
            log::warn!("could not announce a locked sign-in: {error}");
        }
    }

    fn commands(&self) -> Vec<String> {
        // The agents outside OmniTerm only while the setting allows a browser to reach them.
        let outside = if crate::external_agents::browser_allowed(&self.app) {
            super::outside_agents::COMMANDS
        } else {
            &[]
        };
        let workbench = self.ide().map(|ide| ide.commands()).unwrap_or_default();
        workbench
            .into_iter()
            .chain(table::COMMANDS.iter().chain(outside).copied())
            .map(str::to_string)
            .collect()
    }

    fn connected(&self, client: Client) {
        let label = client.label().to_string();
        if let Some(state) = self.app.try_state::<WebAccessState>() {
            state.hub.add(client.clone());
        }
        if let Some(ide) = self.ide() {
            ide.connect(
                &label,
                Arc::new(move |name, payload| {
                    client.event(name, payload);
                }),
            );
        }
        super::changed(&self.app);
    }

    fn invoke(&self, client: Client, cmd: String, args: Value) -> Reply {
        if let Some(ide) = self.ide().filter(|ide| ide.commands().contains(&&*cmd)) {
            let label = client.label().to_string();
            let emit = Arc::new(move |id: u64, data: Value| {
                // Channel ids are the browser's own, and it numbers them in 32 bits.
                if let Ok(id) = u32::try_from(id) {
                    client.channel(id, data);
                }
            });
            let reply = ide.invoke(label, cmd.clone(), args, emit);
            return actions::announce_chat(self.app.clone(), &cmd, reply);
        }
        table::invoke(self.app.clone(), client, cmd, args)
    }

    fn disconnected(&self, label: &str) {
        if let Some(state) = self.app.try_state::<WebAccessState>() {
            state.hub.remove(label);
        }
        if let Some(state) = self
            .app
            .try_state::<crate::external_agents::ExternalAgentsState>()
        {
            state.close_of(label);
        }
        if let Some(ide) = self.ide() {
            ide.disconnect(label);
        }
        super::changed(&self.app);
    }
}

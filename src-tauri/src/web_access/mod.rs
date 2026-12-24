//! The desktop side of Web Access: hosts the server (`crates/web-access`), switches it with the
//! built-in feature, and connects signed-in browsers to the terminals and app commands.
//!
//! Whoever signs in can run commands on this computer, so everything a browser may do is listed:
//! `table::COMMANDS` here and `ide_app::web::commands()` for the workbench.

mod actions;
mod args;
mod assets;
mod backend;
pub(crate) mod commands;
mod events;
mod hub;
mod ide;
mod lanes;
mod login_theme;
mod outside_agents;
mod pairing;
mod sessions;
mod settings;
mod sizes;
mod table;
mod terminals;

#[cfg(test)]
mod test_browser;
#[cfg(test)]
mod tests;

use std::sync::{Arc, Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::Duration;

use app_core::builtin_features::{self as features, WEB_ACCESS};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use web_server::{ClientInfo, WebConfig, WebError, WebServer};

pub(crate) use ide::{DesktopIde, IdeBridge};

/// Tells the desktop's windows to read the status again.
pub(crate) const CHANGED_EVENT: &str = "omniterm://web-access-changed";
/// Tells the desktop that wrong passwords locked a client out.
pub(crate) const LOCKED_EVENT: &str = "omniterm://web-access-locked";
/// How long the reply to a browser that switched Web Access off has to reach it.
const REPLY_GRACE: Duration = Duration::from_millis(300);

/// Managed state. `control` serializes start, stop, the switch and saving, so they never race.
#[derive(Default)]
pub(crate) struct WebAccessState {
    control: Mutex<Control>,
    pub(crate) hub: hub::Hub,
    pub(crate) sizes: sizes::Sizes,
    pub(crate) open: sessions::OpenSessions,
    pub(crate) lanes: Arc<lanes::Lanes>,
    ide: OnceLock<Arc<dyn IdeBridge>>,
}

#[derive(Default)]
struct Control {
    server: Option<WebServer>,
    /// Why the server is not running although it should be.
    error: Option<String>,
    shutting_down: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WebAccessStatus {
    enabled: bool,
    running: bool,
    configured: bool,
    username: String,
    port: u16,
    network: bool,
    urls: Vec<String>,
    fingerprint: Option<String>,
    clients: Vec<ClientInfo>,
    error: Option<String>,
}

/// What the settings page saves. `password: None` keeps the stored one. No `Debug`: it holds a
/// password.
pub(crate) struct SaveRequest {
    pub(crate) username: String,
    pub(crate) password: Option<String>,
    pub(crate) port: u16,
    pub(crate) network: bool,
}

fn state<R: Runtime>(app: &AppHandle<R>) -> Result<tauri::State<'_, WebAccessState>, String> {
    app.try_state::<WebAccessState>()
        .ok_or_else(|| "Web Access is not initialised.".to_string())
}

fn control(state: &WebAccessState) -> MutexGuard<'_, Control> {
    state.control.lock().unwrap_or_else(PoisonError::into_inner)
}

fn is_on<R: Runtime>(app: &AppHandle<R>) -> bool {
    features::is_enabled(&crate::settings::read_settings(app), WEB_ACCESS)
}

fn write_switch<R: Runtime>(app: &AppHandle<R>, enabled: bool) -> Result<(), String> {
    let stored = crate::settings::read_settings(app);
    let patch = features::enabled_patch(&stored, WEB_ACCESS, enabled)
        .ok_or_else(|| "Web Access is not a built-in feature.".to_string())?;
    crate::settings::write_settings_raw(app, crate::settings::merge_shallow(&stored, &patch))
}

fn changed<R: Runtime>(app: &AppHandle<R>) {
    if let Err(error) = app.emit(CHANGED_EVENT, ()) {
        log::warn!("could not announce a Web Access change: {error}");
    }
}

/// Start the server unless it is already running.
fn start<R: Runtime>(app: &AppHandle<R>, control: &mut Control) -> Result<(), String> {
    if control.shutting_down {
        return Err("OmniTerm is closing.".to_string());
    }
    if control.server.is_none() {
        let store = settings::Store::of(app)?;
        let server = WebServer::start(
            store.config.load(),
            store.tls_dir,
            Arc::new(backend::AppBackend::new(app.clone())),
            tauri::async_runtime::handle().inner(),
        )
        .map_err(|error| error.to_string())?;
        control.server = Some(server);
    }
    control.error = None;
    Ok(())
}

fn stop(control: &mut Control) {
    if let Some(server) = control.server.take() {
        server.stop();
    }
}

/// Keep what the app was asked to do at its start: subscribe to the events browsers are told
/// about, and start the server when the feature is on. `smoke` (the coverage run) never listens.
pub(crate) fn setup<R: Runtime>(app: &AppHandle<R>, bridge: Arc<dyn IdeBridge>, smoke: bool) {
    let Ok(state) = state(app) else {
        log::error!("[setup] Web Access state is missing");
        return;
    };
    // Set once: a second setup keeps the first bridge.
    let _ = state.ide.set(bridge);
    events::forward(app);
    if smoke || !is_on(app) {
        return;
    }
    let mut control = control(&state);
    // The switch stays on: the settings page shows why it is not running.
    if let Err(error) = start(app, &mut control) {
        log::warn!("[setup] Web Access did not start: {error}");
        control.error = Some(error);
    }
}

/// Stop for good: the app is exiting.
pub(crate) fn shutdown<R: Runtime>(app: &AppHandle<R>) {
    let Ok(state) = state(app) else {
        return;
    };
    let mut control = control(&state);
    control.shutting_down = true;
    stop(&mut control);
}

/// The built-in feature's switch. Switching on starts the server first, and leaves the feature off
/// with the reason when it cannot start.
pub(crate) fn switch<R: Runtime>(app: &AppHandle<R>, enabled: bool) -> Result<(), String> {
    let state = state(app)?;
    let mut control = control(&state);
    if enabled {
        control.error = None;
        start(app, &mut control)?;
        if let Err(error) = write_switch(app, true) {
            stop(&mut control);
            return Err(error);
        }
    } else {
        write_switch(app, false)?;
        stop(&mut control);
        control.error = None;
    }
    drop(control);
    changed(app);
    Ok(())
}

/// Switch off for the browser that asked: the reply has to leave before the sockets close.
pub(crate) fn switch_off_after_reply<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let state_guard = state(app)?;
    let held = control(&state_guard);
    write_switch(app, false)?;
    drop(held);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(REPLY_GRACE).await;
        let Ok(state) = state(&app) else {
            return;
        };
        let mut control = control(&state);
        // Switched on again at the desktop meanwhile: keep serving.
        if is_on(&app) {
            return;
        }
        stop(&mut control);
        control.error = None;
        drop(control);
        changed(&app);
    });
    Ok(())
}

/// Store the sign-in settings, restarting the server when the feature is on. Hashes the password,
/// so it blocks.
pub(crate) fn save<R: Runtime>(
    app: &AppHandle<R>,
    request: SaveRequest,
) -> Result<WebAccessStatus, String> {
    let username = request.username.trim().to_string();
    web_server::validate_username(&username).map_err(|error| error.to_string())?;
    if request.port == 0 {
        return Err("Choose a port between 1 and 65535.".to_string());
    }
    let hash = match request.password.filter(|password| !password.is_empty()) {
        Some(password) => {
            Some(web_server::hash_password(&password).map_err(|error| error.to_string())?)
        }
        None => None,
    };
    let state = state(app)?;
    let mut control = control(&state);
    let store = settings::Store::of(app)?;
    let password_hash = hash.unwrap_or_else(|| store.config.load().password_hash);
    if password_hash.is_empty() {
        return Err(WebError::NotConfigured.to_string());
    }
    store
        .config
        .save(&WebConfig {
            username,
            password_hash,
            port: request.port,
            network: request.network,
        })
        .map_err(|error| format!("Could not save the Web Access settings: {error}"))?;
    stop(&mut control);
    control.error = None;
    if is_on(app) {
        if let Err(error) = start(app, &mut control) {
            control.error = Some(error);
        }
    }
    drop(control);
    changed(app);
    status(app)
}

/// Never holds the password or its hash.
pub(crate) fn status<R: Runtime>(app: &AppHandle<R>) -> Result<WebAccessStatus, String> {
    let state = state(app)?;
    let control = control(&state);
    let config = settings::Store::of(app)?.config.load();
    let server = control.server.as_ref();
    Ok(WebAccessStatus {
        enabled: is_on(app),
        running: server.is_some(),
        configured: !config.username.is_empty() && !config.password_hash.is_empty(),
        username: config.username,
        port: config.port,
        network: config.network,
        urls: server.map(WebServer::urls).unwrap_or_default(),
        fingerprint: server.and_then(WebServer::fingerprint),
        clients: server.map(WebServer::clients).unwrap_or_default(),
        error: control.error.clone(),
    })
}

pub(crate) fn sign_out_all<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let state = state(app)?;
    if let Some(server) = control(&state).server.as_ref() {
        server.sign_out_all();
    }
    Ok(())
}

/// A desktop window resized a session: browsers watching it follow.
pub(crate) fn desktop_resized<R: Runtime>(
    window: &tauri::Window<R>,
    id: &str,
    cols: u16,
    rows: u16,
) {
    sizes::resized(
        window.app_handle(),
        id,
        cols,
        rows,
        sizes::Asker::Window(window.label()),
    );
}

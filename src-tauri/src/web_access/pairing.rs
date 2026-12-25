//! Signing another device in by QR code (`crates/web-access/src/pairing.rs`), from the desktop's
//! side. Reached only through the main window's commands: no browser list names them.

use std::net::Ipv4Addr;

use serde::Serialize;
use tauri::{AppHandle, Runtime};
use web_server::PairingStatus;

/// The popup's view of a new link. The link itself, with its token, stays in Rust.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PairingView {
    id: u64,
    expires_in: u64,
    qr: Vec<String>,
}

/// Whether another device can open `url`, which is one of the server's IPv4 addresses.
pub(super) fn opens_elsewhere(url: &str) -> bool {
    url.split_once("://")
        .and_then(|(_, rest)| rest.split(':').next())
        .and_then(|host| host.parse::<Ipv4Addr>().ok())
        .is_some_and(|host| !host.is_loopback() && !host.is_unspecified())
}

pub(super) fn start<R: Runtime>(app: &AppHandle<R>, url: &str) -> Result<PairingView, String> {
    let state = super::state(app)?;
    let control = super::control(&state);
    let Some(server) = control.server.as_ref() else {
        return Err("Web Access is not running.".to_string());
    };
    if !opens_elsewhere(url) {
        return Err("Allow other devices on this network to sign one in by QR code.".to_string());
    }
    let offer = server
        .start_pairing(url)
        .map_err(|error| error.to_string())?;
    Ok(PairingView {
        id: offer.id,
        expires_in: offer.expires_in,
        qr: offer.qr,
    })
}

/// A server that stopped took its pairing with it.
fn on_server<R: Runtime>(
    app: &AppHandle<R>,
    act: impl FnOnce(&web_server::WebServer) -> PairingStatus,
) -> Result<PairingStatus, String> {
    let state = super::state(app)?;
    let control = super::control(&state);
    Ok(control
        .server
        .as_ref()
        .map_or(PairingStatus::Cancelled, act))
}

pub(super) fn status<R: Runtime>(app: &AppHandle<R>, id: u64) -> Result<PairingStatus, String> {
    on_server(app, |server| server.pairing_status(id))
}

pub(super) fn confirm<R: Runtime>(
    app: &AppHandle<R>,
    id: u64,
    code: &str,
) -> Result<PairingStatus, String> {
    on_server(app, |server| server.confirm_pairing(id, code))
}

pub(super) fn cancel<R: Runtime>(app: &AppHandle<R>, id: u64) -> Result<(), String> {
    let state = super::state(app)?;
    if let Some(server) = super::control(&state).server.as_ref() {
        server.cancel_pairing(id);
    }
    Ok(())
}

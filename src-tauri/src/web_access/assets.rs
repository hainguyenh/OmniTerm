//! The frontend bundle, as the server hands it out.

use tauri::{AppHandle, Runtime};
use web_server::Asset;

const INDEX: &str = "/index.html";

/// Shown instead of a blank page by a build that has no bundle, which happens in development.
const NO_BUNDLE: &str =
    "<!doctype html>\n<html><head><meta charset=\"utf-8\"><title>OmniTerm</title></head>\
<body><p>This build of OmniTerm has no web bundle to serve. In development, build it once with \
<code>pnpm build:frontend</code>, then reload.</p></body></html>";

pub(crate) fn from_app<R: Runtime>(app: &AppHandle<R>, path: &str) -> Option<Asset> {
    let resolver = app.asset_resolver();
    // A development build embeds nothing; Tauri then reads the built `dist` folder, if any.
    let embedded = resolver.iter().next().is_some();
    let listed = embedded && resolver.iter().any(|(key, _)| key == path);
    lookup(path, embedded, listed, || {
        resolver.get(path.to_string()).map(|asset| Asset {
            bytes: asset.bytes,
            mime: asset.mime_type,
        })
    })
}

/// Tauri's resolver answers an unknown path with `index.html`; a browser must get nothing instead,
/// so an embedded bundle is only read for a path it really holds.
fn lookup(
    path: &str,
    embedded: bool,
    listed: bool,
    read: impl FnOnce() -> Option<Asset>,
) -> Option<Asset> {
    if embedded {
        return if listed { read() } else { None };
    }
    read().or_else(|| {
        (path == INDEX).then(|| Asset {
            bytes: NO_BUNDLE.as_bytes().to_vec(),
            mime: "text/html".to_string(),
        })
    })
}

#[cfg(test)]
#[path = "assets_tests.rs"]
mod tests;

//! OmniTerm's own commands a browser may run; the workbench's are `ide_app::web::commands()`.
//! Anything on neither list is refused by the server, and again here.

use serde_json::{json, Value};
use tauri::{AppHandle, Runtime};
use web_server::{Client, Reply};

use super::{actions, args, sessions, settings, terminals};

/// Reads and the terminal calls, the two requests to the desktop, and the built-in switches.
pub(crate) const COMMANDS: &[&str] = &[
    "ack_session_output",
    "agent_quota_detect",
    "agent_quota_get_held",
    "agent_quota_info",
    "agent_quota_list_profiles",
    "agent_sessions_load",
    "attach_session",
    "builtin_plugin_ids",
    "get_settings",
    "get_version",
    "list_themes",
    "list_workspaces",
    "omni_plugin_list",
    "omni_plugin_set_enabled",
    "resize_session",
    "send_session_input",
    "session_rename",
    "web_launch_terminal",
    "web_sessions_list",
    "web_upload",
];

fn forbidden(cmd: &str) -> Value {
    json!({ "kind": "forbidden", "message": format!("{cmd} is not available in a browser") })
}

/// Called in message order and returns at once; the terminal calls take their place in line here.
pub(super) fn invoke<R: Runtime>(
    app: AppHandle<R>,
    client: Client,
    cmd: String,
    args: Value,
) -> Reply {
    match cmd.as_str() {
        "attach_session" => terminals::attach(app, client, &args),
        "send_session_input" => terminals::input(app, &args),
        "resize_session" => terminals::resize(app, client, &args),
        "ack_session_output" => terminals::ack(&app, &client, &args),
        other if super::outside_agents::COMMANDS.contains(&other) => {
            super::outside_agents::invoke(app, client, other, &args)
        }
        other if COMMANDS.contains(&other) => args::reply(run(app, cmd, args)),
        other => {
            let refusal = forbidden(other);
            Box::pin(async move { Err(refusal) })
        }
    }
}

fn json_of(value: impl serde::Serialize) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|error| error.to_string())
}

/// A profile's folder holds its sign-in; a browser only needs to know which profile it is.
fn without_profile_dirs(mut list: Value) -> Value {
    for row in list.as_array_mut().into_iter().flatten() {
        if let Some(dir) = row.get_mut("profileDir") {
            *dir = Value::Null;
        }
    }
    list
}

async fn run<R: Runtime>(app: AppHandle<R>, cmd: String, args: Value) -> Result<Value, String> {
    match cmd.as_str() {
        "web_sessions_list" => sessions::list(app).await,
        "session_rename" => {
            let id = args::text(&args, "id", 256)?;
            crate::session_names::rename(&app, id, args::text(&args, "name", 1024)?)?;
            Ok(Value::Null)
        }
        "web_launch_terminal" => actions::launch(&app, &args),
        "web_upload" => actions::upload(app, args).await,
        "get_settings" => Ok(settings::for_browser(&crate::settings::read_settings(&app))),
        "get_version" => json_of(crate::app_utils::get_version(app).await?),
        "list_themes" => json_of(crate::themes::list_themes(app).await?),
        "list_workspaces" => json_of(crate::workspace::list_workspaces(app).await?),
        "builtin_plugin_ids" => json_of(crate::builtin_plugins::builtin_plugin_ids()),
        "omni_plugin_list" => json_of(crate::builtin_features::descriptors(&app)),
        "omni_plugin_set_enabled" => set_feature(&app, &args),
        "agent_sessions_load" => json_of(crate::agent_session::agent_sessions_load(app).await?),
        "agent_quota_info" => {
            json_of(crate::agent_quota::usage_commands::agent_quota_info(app).await)
        }
        "agent_quota_detect" => {
            json_of(crate::agent_quota::agent_quota_detect(app).await?).map(without_profile_dirs)
        }
        "agent_quota_list_profiles" => {
            json_of(crate::agent_quota::usage_commands::agent_quota_list_profiles(app).await?)
                .map(without_profile_dirs)
        }
        "agent_quota_get_held" => {
            let session = args.get("sessionId").and_then(Value::as_str);
            let session = session.map(str::to_string);
            json_of(crate::agent_quota::agent_quota_get_held(app, session).await?)
        }
        other => Err(format!("{other} is not available")),
    }
}

/// `omni_plugin_set_enabled({ id, enabled })`. A browser may switch every built-in feature, and
/// Web Access only off: it is on while a browser can ask.
fn set_feature<R: Runtime>(app: &AppHandle<R>, args: &Value) -> Result<Value, String> {
    let id = args::text(args, "id", 128)?;
    let enabled = args
        .get("enabled")
        .and_then(Value::as_bool)
        .ok_or_else(|| "argument enabled: expected true or false".to_string())?;
    if id != app_core::builtin_features::WEB_ACCESS {
        return crate::plugin_commands::omni_plugin_set_enabled(
            app.clone(),
            id.to_string(),
            enabled,
        );
    }
    if !enabled {
        super::switch_off_after_reply(app)?;
        crate::plugin_commands::notify_plugins_changed(app);
    } else if !crate::builtin_features::is_enabled(app, id) {
        return Err("Web Access can only be switched on at the computer running it.".to_string());
    }
    crate::builtin_features::descriptors(app)
        .into_iter()
        .find(|row| row["id"] == id)
        .ok_or_else(|| "Web Access is not a built-in feature.".to_string())
}

#[cfg(test)]
#[path = "table_tests.rs"]
mod tests;

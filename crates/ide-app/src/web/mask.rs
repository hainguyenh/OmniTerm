//! What a browser is told of the settings and agents: nothing that holds a password, a token or
//! the environment of a program. A browser cannot write settings, so the gaps are never saved.

use ide_core::settings::Settings;
use serde_json::{Value, json};

/// The sections the editor, project tree and chats read; every other one (proxy, SSH,
/// deployment, run targets, tools, plugins…) stays at its default, as would any added later.
pub(super) fn settings(settings: Settings) -> Settings {
    let defaults = Settings::default();
    let mut shown = Settings {
        general: settings.general,
        appearance: settings.appearance,
        editor: settings.editor,
        keymap: settings.keymap,
        files: settings.files,
        index: settings.index,
        keymap_overrides: settings.keymap_overrides,
        custom_keymaps: settings.custom_keymaps,
        notifications: settings.notifications,
        project_structure: settings.project_structure,
        inspections: settings.inspections,
        spelling: settings.spelling,
        actions_on_save: settings.actions_on_save,
        agents: settings.agents,
        ..Settings::default()
    };
    shown.languages.markdown = settings.languages.markdown;
    shown.general.update_source = defaults.general.update_source;
    shown.agents.mcp_servers.clear();
    shown.agents.session_folders.clear();
    shown
}

fn each(list: &mut Value, mask: impl Fn(&mut serde_json::Map<String, Value>)) {
    list.as_array_mut().into_iter().flatten().filter_map(Value::as_object_mut).for_each(mask);
}

/// `agent_providers`: without environments and command-line arguments.
pub(super) fn providers(list: &mut Value) {
    each(list, |provider| {
        let program = provider.get("program").cloned().unwrap_or_default();
        provider.insert("command".into(), program);
        provider.insert("env".into(), json!({}));
        provider.insert("args".into(), json!([]));
        provider.insert("defaultArgs".into(), json!([]));
    });
}

/// `agent_mcp_list`: which servers there are, not how to reach them.
pub(super) fn mcp_servers(list: &mut Value) {
    each(list, |server| {
        for key in ["args", "env", "headers"] {
            server.insert(key.into(), json!([]));
        }
        server.insert("url".into(), Value::Null);
    });
}

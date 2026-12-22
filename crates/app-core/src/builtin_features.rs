//! Native features that ship inside OmniTerm and that the user can switch from the Plugins
//! dialog (Agent Quota, Always Awake, Web Access). Some used to be Node plugins; they are compiled
//! in, so only their on/off state remains plugin-like.
//!
//! The state is stored sparsely in the app settings: `disabledBuiltinFeatures` lists the features
//! that are off although they default to on, `enabledBuiltinFeatures` those that are on although
//! they default to off. A fresh settings file mentions neither.

use serde_json::{json, Map, Value};

pub const AGENT_QUOTA: &str = "omniterm.agent-quota";
pub const ALWAYS_AWAKE: &str = "omniterm.always-awake";
pub const WEB_ACCESS: &str = "omniterm.web-access";

/// The app-settings key holding the ids of the default-on features that are switched off.
pub const SETTINGS_KEY: &str = "disabledBuiltinFeatures";
/// The app-settings key holding the ids of the default-off features that are switched on.
pub const ENABLED_KEY: &str = "enabledBuiltinFeatures";

pub struct BuiltinFeature {
    pub id: &'static str,
    pub name: &'static str,
    pub description: &'static str,
    pub default_on: bool,
}

pub const FEATURES: [BuiltinFeature; 3] = [
    BuiltinFeature {
        id: AGENT_QUOTA,
        name: "Agent Quota",
        description: "Shows AI agent quota per terminal, suspends an agent at its limit and wakes profiles on schedule.",
        default_on: true,
    },
    BuiltinFeature {
        id: ALWAYS_AWAKE,
        name: "Always Awake",
        description: "Keeps the Windows host awake while OmniTerm work is active.",
        default_on: true,
    },
    BuiltinFeature {
        id: WEB_ACCESS,
        name: "Web Access",
        description: "Opens OmniTerm in a browser after signing in. Whoever signs in can use this computer's terminals.",
        default_on: false,
    },
];

pub fn find(id: &str) -> Option<&'static BuiltinFeature> {
    FEATURES.iter().find(|feature| feature.id == id)
}

/// The known feature ids listed under `key`; anything unreadable is left out.
fn listed(settings: &Value, key: &str) -> Vec<String> {
    settings
        .get(key)
        .and_then(Value::as_array)
        .map(|ids| {
            ids.iter()
                .filter_map(Value::as_str)
                .filter(|id| find(id).is_some())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

/// Whether `id` is on. Anything unreadable in the settings counts as the feature's default, and
/// an id that is no feature counts as on.
pub fn is_enabled(settings: &Value, id: &str) -> bool {
    let default_on = find(id).map_or(true, |feature| feature.default_on);
    let key = if default_on {
        SETTINGS_KEY
    } else {
        ENABLED_KEY
    };
    listed(settings, key).iter().any(|other| other == id) != default_on
}

/// Whether Agent Quota is doing any work: the built-in feature is on (Plugins) and its own master
/// switch, `agentQuota.enabled` in the same settings, is not off. Both default to on, so anything
/// missing or unreadable counts as on. Detection, quota reads, wakes, status line text and the
/// sub-agent guard all stand down while this is false; hooks and stored data are left as they are.
pub fn agent_quota_active(settings: &Value) -> bool {
    is_enabled(settings, AGENT_QUOTA)
        && settings
            .get("agentQuota")
            .and_then(|quota| quota.get("enabled"))
            .and_then(Value::as_bool)
            .unwrap_or(true)
}

/// The settings patch that turns `id` on or off; `None` for an id that is not a built-in feature.
pub fn enabled_patch(settings: &Value, id: &str, enabled: bool) -> Option<Value> {
    let feature = find(id)?;
    let key = if feature.default_on {
        SETTINGS_KEY
    } else {
        ENABLED_KEY
    };
    let mut ids: Vec<String> = listed(settings, key)
        .into_iter()
        .filter(|other| other != id)
        .collect();
    // Only a state other than the default is listed.
    if enabled != feature.default_on {
        ids.push(id.to_string());
    }
    ids.sort();
    let mut patch = Map::new();
    patch.insert(key.to_string(), json!(ids));
    Some(Value::Object(patch))
}

/// Drop the feature state from a settings patch the renderer sent. Windows
/// save whole settings objects they read earlier; a stale copy must not switch a feature back the
/// user just toggled, so only `enabled_patch` (through its own command) writes these keys.
pub fn strip_patch(patch: &mut Value) {
    if let Some(fields) = patch.as_object_mut() {
        fields.remove(SETTINGS_KEY);
        fields.remove(ENABLED_KEY);
    }
}

/// Keep the stored default-off switches in settings an import is about to write: Web Access must
/// neither start nor stop because of a file. The default-on features do follow a backup.
pub fn keep_opt_ins(stored: &Value, imported: &mut Value) {
    let Some(imported) = imported.as_object_mut() else {
        return;
    };
    imported.remove(ENABLED_KEY);
    if let Some(ids) = stored.get(ENABLED_KEY) {
        imported.insert(ENABLED_KEY.to_string(), ids.clone());
    }
}

/// The features as rows of the plugin list.
pub fn descriptors(settings: &Value, version: &str) -> Vec<Value> {
    FEATURES
        .iter()
        .map(|feature| {
            let enabled = is_enabled(settings, feature.id);
            json!({
                "id": feature.id,
                "name": feature.name,
                "description": feature.description,
                "version": version,
                "permissions": ["renderer"],
                "source": "bundled",
                "enabled": enabled,
                "status": if enabled { "loaded" } else { "disabled" },
            })
        })
        .collect()
}

#[cfg(test)]
#[path = "builtin_features_tests.rs"]
mod tests;

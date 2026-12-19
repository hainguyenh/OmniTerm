//! The MCP servers a running Claude Code session loaded (`mcp_status`) and turning one on or
//! off (`mcp_toggle`).
use serde_json::{Value, json};

/// The `mcp_status` reply as `{ "servers": [{ name, status, scope }] }`. Keep only names and
/// states: the reply also carries each server's config (commands, URLs, headers, env), which
/// must never reach the renderer.
pub(super) fn servers(status: &Value) -> Value {
    let servers: Vec<Value> = status
        .get("mcpServers")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|server| {
            let name = server.get("name").and_then(Value::as_str).filter(|name| !name.is_empty())?;
            let status = server.get("status").and_then(Value::as_str).unwrap_or("pending");
            let mut row = json!({ "name": name, "status": status });
            if let Some(scope) = server.get("scope").and_then(Value::as_str) {
                row["scope"] = json!(scope);
            }
            Some(row)
        })
        .collect();
    json!({ "servers": servers })
}

/// The control request that turns server `name` on or off. Claude Code records the choice for
/// the project (`disabledMcpServers`), as its own `/mcp` menu does.
pub(super) fn toggle(name: &str, enabled: bool) -> Value {
    json!({ "subtype": "mcp_toggle", "serverName": name, "enabled": enabled })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_keeps_names_states_and_scopes_but_never_config() {
        let reply = json!({
            "mcpServers": [
                { "name": "github", "status": "connected", "scope": "user",
                  "config": { "type": "http", "url": "https://example.invalid", "headers": { "Authorization": "x" } } },
                { "name": "local", "status": "disabled", "transport": "stdio", "config": { "env": { "TOKEN": "x" } } },
                { "name": "", "status": "connected" },
                { "status": "connected" },
            ],
            "connectorsPending": false,
        });
        assert_eq!(
            servers(&reply),
            json!({ "servers": [
                { "name": "github", "status": "connected", "scope": "user" },
                { "name": "local", "status": "disabled" },
            ] })
        );
        assert_eq!(servers(&json!({})), json!({ "servers": [] }));
    }

    #[test]
    fn toggle_names_the_server_as_status_reports_it() {
        assert_eq!(
            toggle("My Server", false),
            json!({ "subtype": "mcp_toggle", "serverName": "My Server", "enabled": false })
        );
    }
}

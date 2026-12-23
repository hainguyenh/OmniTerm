//! A browser's use of the agents running outside OmniTerm. Refused unless the person at the
//! computer allowed it in Settings, and a browser reaches only the terminals it opened itself.

use serde_json::{json, Value};
use tauri::{AppHandle, Manager, Runtime};
use web_server::{Client, Reply};

use super::args;
use crate::external_agents::{browser_allowed, commands, ExternalAgentsState, BROWSER_REFUSAL};

/// Offered to a browser only while the setting is on, under the desktop's names.
pub(super) const COMMANDS: &[&str] = &[
    "outside_agents_list",
    "outside_agent_attach",
    "outside_agent_input",
    "outside_agent_detach",
    "outside_agent_transcript",
];

fn agent(args: &Value) -> Result<(u32, u64), String> {
    let pid = args::number(args, "pid")?;
    let pid = u32::try_from(pid).map_err(|_| "argument pid: not a process".to_string())?;
    Ok((pid, args::number(args, "startedAt")?))
}

fn mirror(args: &Value) -> Result<u32, String> {
    u32::try_from(args::number(args, "id")?).map_err(|_| "argument id: not a terminal".to_string())
}

fn optional(args: &Value, name: &str) -> Result<Option<String>, String> {
    match args.get(name) {
        None | Some(Value::Null) => Ok(None),
        Some(_) => args::text(args, name, 64).map(|text| Some(text.to_string())),
    }
}

/// Called in message order; input is written before this returns, so typing keeps its order.
pub(super) fn invoke<R: Runtime>(
    app: AppHandle<R>,
    client: Client,
    cmd: &str,
    args: &Value,
) -> Reply {
    if !browser_allowed(&app) {
        let refusal = json!({ "kind": "forbidden", "message": BROWSER_REFUSAL });
        return Box::pin(std::future::ready(Err(refusal)));
    }
    match run(app, client, cmd, args) {
        Ok(reply) => reply,
        Err(error) => args::ready(Err(error)),
    }
}

fn run<R: Runtime>(
    app: AppHandle<R>,
    client: Client,
    cmd: &str,
    args: &Value,
) -> Result<Reply, String> {
    let owner = client.label().to_string();
    Ok(match cmd {
        "outside_agents_list" => args::reply(async move { to_json(commands::list(app).await?) }),
        "outside_agent_attach" => {
            let (pid, started_at) = agent(args)?;
            let channel = args::channel(args, "onFrame")?;
            let sink = Box::new(move |frame| {
                serde_json::to_value(frame).is_ok_and(|frame| client.channel(channel, frame))
            });
            args::reply(async move {
                to_json(commands::attach(app, pid, started_at, Some(owner), sink).await?)
            })
        }
        "outside_agent_input" => {
            let id = mirror(args)?;
            let data = args::text(args, "data", super::terminals::MAX_INPUT_BYTES)?;
            let outcome = app
                .state::<ExternalAgentsState>()
                .input(id, Some(&owner), data);
            args::ready(outcome.map(|()| Value::Null))
        }
        "outside_agent_detach" => {
            app.state::<ExternalAgentsState>()
                .close(mirror(args)?, Some(&owner));
            args::ready(Ok(Value::Null))
        }
        "outside_agent_transcript" => {
            let (pid, started_at) = agent(args)?;
            let session = optional(args, "sessionId")?;
            let speaker = optional(args, "speaker")?;
            let offset = args::number(args, "offset")?;
            args::reply(async move {
                to_json(commands::transcript(app, pid, started_at, session, offset, speaker).await?)
            })
        }
        other => return Err(format!("{other} is not available")),
    })
}

fn to_json(value: impl serde::Serialize) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|error| error.to_string())
}

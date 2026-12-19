import { useEffect, useId, useState, type ReactNode } from "react";
import clsx from "clsx";
import type { AgentTask, GlobalMcpServer, LiveMcpServer } from "@/bindings";
import { call, commands } from "@/platform/ipc";
import { T, Toggle, selectableText } from "@/ui";
import { InfoNotes } from "./InfoNotes";
import { setTaskConfig } from "./store";
import styles from "./SessionMcp.module.css";

export function SessionMcp({ task, open = true, toggle }: {
  task: AgentTask;
  open?: boolean;
  /** Collapses or expands the pane this panel fills. */
  toggle?: ReactNode;
}) {
  const identity = JSON.stringify([task.id, task.provider, task.profileId, task.profileBindingKey]);
  return <SessionMcpPanel key={identity} task={task} open={open} toggle={toggle} />;
}

type Live = LiveMcpServer[] | "loading" | null;

const STATUS: Record<string, string> = {
  connected: "Connected",
  pending: "Connecting…",
  failed: "Failed",
  "needs-auth": "Needs sign-in",
  disabled: "Off",
};

/** The servers the running agent loaded, each with a switch. `null` when it can't say. */
function useLiveServers(task: AgentTask) {
  // A Claude Code chat that isn't connected yet is connected to answer, without a prompt.
  const supported = !!task.capabilities?.liveMcp || (task.provider === "claude" && task.status !== "archived" && !task.paused);
  const starting = task.status === "starting";
  const [servers, setServers] = useState<Live>(supported ? "loading" : null);
  useEffect(() => {
    if (!supported || starting) return;
    let active = true;
    void call(commands.agentLiveMcp(task.id)).then(
      (rows) => { if (active) setServers(rows); },
      () => { if (active) setServers(null); },
    );
    return () => { active = false; };
  }, [task.id, supported, starting]);
  return [supported ? servers : null, setServers] as const;
}

function LiveServers({ task, servers, onChange }: {
  task: AgentTask;
  servers: LiveMcpServer[];
  onChange: (servers: LiveMcpServer[] | null) => void;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  async function turn(name: string, enabled: boolean) {
    setBusy(name);
    setFailed(null);
    try {
      onChange(await call(commands.agentSetLiveMcp(task.id, name, enabled)));
    } catch {
      setFailed(name);
      // The agent may have recorded the choice even though the server didn't connect.
      onChange(await call(commands.agentLiveMcp(task.id)).catch(() => null));
    } finally {
      setBusy(null);
    }
  }

  if (!servers.length) return <p><T>No servers loaded.</T></p>;
  return (
    <>
      <ul>{servers.map(({ name, status }) => (
        <li key={name}>
          <span>{name}</span>
          <small>{STATUS[status] ? <T>{STATUS[status]}</T> : status}</small>
          <Toggle
            aria-label={name}
            checked={status !== "disabled"}
            disabled={busy !== null}
            onChange={(enabled) => void turn(name, enabled)}
          />
        </li>
      ))}</ul>
      {failed && <p role="alert"><T>Couldn’t change this MCP server:</T> {failed}</p>}
    </>
  );
}

type Inventory = GlobalMcpServer[] | "loading" | "unavailable" | "failed";

function ServerLists({ task }: { task: AgentTask }) {
  const [inventory, setInventory] = useState<Inventory>("loading");
  useEffect(() => {
    let active = true;
    void call(commands.agentGlobalMcp(task.id)).then(
      (servers) => { if (active) setInventory(servers ?? "unavailable"); },
      () => { if (active) setInventory("failed"); },
    );
    return () => { active = false; };
  }, [task.id]);

  const servers = task.sessionMcpServers;
  const global = new Map(Array.isArray(inventory) ? inventory.map((row) => [row.name, row]) : []);
  // Keep the session authoritative. A matching global definition must not
  // create a second row, change a control, or imply a connection.
  const supplied = new Set(servers);
  const others = [...global.values()].filter((row) => !supplied.has(row.name));

  return (
    <>
      {servers == null ? (
        <p><T>Not reported yet.</T></p>
      ) : servers.length === 0 ? (
        <p><T>None passed by OmniTerm.</T></p>
      ) : (
        <>
          <ul>{servers.map((name) => (
            <li key={name}>
              <span>{name}</span>
              {global.has(name) && (
                <small>{global.get(name)?.disabled ? <T>Disabled in global config</T> : <T>Also in global config</T>}</small>
              )}
            </li>
          ))}</ul>
        </>
      )}
      <strong className={styles.global}><T>Agent global config</T></strong>
      {inventory === "loading" ? (
        <p role="status"><T>Reading…</T></p>
      ) : inventory === "unavailable" ? (
        <p><T>Unavailable for this profile.</T></p>
      ) : inventory === "failed" ? (
        <p role="status"><T>Couldn’t read the global config.</T></p>
      ) : inventory.length === 0 ? (
        <p><T>None configured.</T></p>
      ) : (
        <>
          {others.length > 0 ? (
            <ul>{others.map(({ name, disabled }) => (
              <li key={name}><span>{name}</span>{disabled && <small><T>Disabled</T></small>}</li>
            ))}</ul>
          ) : (
            <p><T>All listed above.</T></p>
          )}
        </>
      )}
    </>
  );
}

function SessionMcpPanel({ task, open, toggle }: { task: AgentTask; open: boolean; toggle?: ReactNode }) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const [live, setLive] = useLiveServers(task);
  const titleId = useId();
  if (!open) return null;
  const options = task.config.filter(({ category, values }) => category === "mcp" && values.length > 0);

  async function change(option: string, value: string) {
    setPending(true);
    setFailed(false);
    try {
      await setTaskConfig(task.id, option, value);
    } catch {
      setFailed(true);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className={styles.pane} aria-labelledby={titleId}>
      <div className={styles.header}>
        {toggle}
        <strong id={titleId} className={styles.title}><T>Session MCP servers</T></strong>
        <InfoNotes label="Session MCP servers">
          {Array.isArray(live) ? (
            <p><T>Loaded by this session. Turning a server off applies now; Claude Code remembers it for this project.</T></p>
          ) : (
            <>
              {!!task.sessionMcpServers?.length && (
                <p><T>Passed to this session by OmniTerm. The agent does not report connection health here.</T></p>
              )}
              <p><T>Agent global config is read only. Global settings don’t confirm which servers the agent loaded.</T></p>
            </>
          )}
          {options.length > 0 ? (
            <p><T>Changes only affect this session. If the agent is idle, they may apply when it resumes.</T></p>
          ) : !Array.isArray(live) && <p><T>This agent has no per-session MCP controls.</T></p>}
        </InfoNotes>
      </div>
      <div className={clsx(styles.panel, selectableText)}>
      {live === "loading" ? (
        <p role="status"><T>Loading servers…</T></p>
      ) : live ? (
        <LiveServers task={task} servers={live} onChange={setLive} />
      ) : (
        <ServerLists task={task} />
      )}
      {options.map((option) => (
        <label key={option.id}>
          {option.name}
          <select
            value={option.current ?? ""}
            disabled={pending}
            onChange={(event) => void change(option.id, event.currentTarget.value)}
          >
            {option.current == null && <option value="" disabled>—</option>}
            {option.values.map((value) => (
              <option key={value.value} value={value.value}>{value.name}</option>
            ))}
          </select>
        </label>
      ))}
      {failed && <p role="alert"><T>Couldn’t change the MCP setting for this session.</T></p>}
      </div>
    </section>
  );
}

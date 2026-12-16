import { useEffect, useId, useRef, useState } from "react";
import type { AgentTask, GlobalMcpServer } from "@/bindings";
import { call, commands } from "@/platform/ipc";
import { T } from "@/ui";
import { setTaskConfig } from "./store";
import styles from "./SessionMcp.module.css";

export function SessionMcp({ task }: { task: AgentTask }) {
  const identity = JSON.stringify([task.id, task.provider, task.profileId, task.profileBindingKey]);
  return <SessionMcpMenu key={identity} task={task} />;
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
        <p><T>This session hasn’t reported any MCP configuration yet.</T></p>
      ) : servers.length === 0 ? (
        <p><T>OmniTerm did not pass any MCP servers to this session.</T></p>
      ) : (
        <>
          <p><T>Passed to this session by OmniTerm. The agent does not report connection health here.</T></p>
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
        <p role="status"><T>Reading global MCP configuration…</T></p>
      ) : inventory === "unavailable" ? (
        <p><T>Global configuration is unavailable for this profile.</T></p>
      ) : inventory === "failed" ? (
        <p role="status"><T>Couldn’t read this agent’s global MCP configuration.</T></p>
      ) : inventory.length === 0 ? (
        <p><T>No global MCP servers configured.</T></p>
      ) : (
        <>
          {others.length > 0 ? (
            <ul>{others.map(({ name, disabled }) => (
              <li key={name}><span>{name}</span>{disabled && <small><T>Disabled</T></small>}</li>
            ))}</ul>
          ) : (
            <p><T>All global names are listed above.</T></p>
          )}
          <p><T>Read only. Global settings don’t confirm which servers the agent loaded.</T></p>
        </>
      )}
    </>
  );
}

function SessionMcpMenu({ task }: { task: AgentTask }) {
  const trigger = useRef<HTMLElement | null>(null);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const titleId = useId();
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
    <details
      className={styles.menu}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || !event.currentTarget.open) return;
        event.stopPropagation();
        event.currentTarget.open = false;
        trigger.current?.focus();
      }}
    >
      <summary ref={(node) => { trigger.current = node; }}><T>MCP</T></summary>
      <section className={styles.panel} aria-labelledby={titleId}>
        <strong id={titleId}><T>Session MCP servers</T></strong>
        {open && <ServerLists task={task} />}
        {options.length > 0 && <p><T>Changes only affect this session. If the agent is idle, they may apply when it resumes.</T></p>}
        {options.length === 0 ? (
          <p><T>This agent does not expose MCP controls for the current session.</T></p>
        ) : options.map((option) => (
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
      </section>
    </details>
  );
}

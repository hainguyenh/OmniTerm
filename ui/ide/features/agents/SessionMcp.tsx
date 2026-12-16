import { useId, useRef, useState } from "react";
import type { AgentTask } from "@/bindings";
import { T } from "@/ui";
import { setTaskConfig } from "./store";
import styles from "./SessionMcp.module.css";

export function SessionMcp({ task }: { task: AgentTask }) {
  return <SessionMcpMenu key={task.id} task={task} />;
}

function SessionMcpMenu({ task }: { task: AgentTask }) {
  const trigger = useRef<HTMLElement | null>(null);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  const titleId = useId();
  const servers = task.sessionMcpServers;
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
        {servers == null ? (
          <p><T>This session hasn’t reported any MCP configuration yet.</T></p>
        ) : servers.length === 0 ? (
          <p><T>OmniTerm did not pass any MCP servers to this session.</T></p>
        ) : (
          <>
            <p><T>Passed to this session by OmniTerm. The agent does not report connection health here.</T></p>
            <ul>{servers.map((name) => <li key={name}>{name}</li>)}</ul>
          </>
        )}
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

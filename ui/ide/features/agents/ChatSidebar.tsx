import { useEffect, useState, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import type { McpServer } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { IconButton, T } from "@/ui";
import { useEditorHeaderSlot, useEditorShown } from "@/workbench/contributions";
import styles from "./ChatSidebar.module.css";
import mcpStyles from "./SessionMcp.module.css";

/**
 * The chat's header actions: `actions` (such as Open Terminal Here), then the sidebar toggle.
 * `inline` keeps them where they are rendered (a chat's own header row) instead of the editor's slot.
 */
export function ChatSidebarToggle({ id, open, onToggle, buttonRef, actions, inline = false }: {
  id: string;
  open: boolean;
  onToggle: () => void;
  buttonRef?: Ref<HTMLButtonElement>;
  actions?: ReactNode;
  inline?: boolean;
}) {
  const slot = useEditorHeaderSlot();
  const shown = useEditorShown();
  if (!shown) return null;
  const button = (
    <>
      {actions}
      <IconButton
        ref={buttonRef}
        className={styles.toggle}
        icon="sidebar"
        title="Toggle Chat Sidebar"
        size="small"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={onToggle}
      />
    </>
  );
  if (inline) return button;
  return slot ? createPortal(button, slot) : <div className={styles.inlineActions}>{button}</div>;
}

export function DraftChatSidebar({ id, provider, trusted }: { id: string; provider: string; trusted: boolean }) {
  const tx = useTx();
  return (
    <aside id={id} className={styles.draftSidebar} aria-label={tx("Chat sidebar")}>
      <section className={mcpStyles.panel} aria-label={tx("Changes")}>
        <strong><T>Changes</T></strong>
        <p><T>Start a task to see its changed files.</T></p>
      </section>
      <section className={mcpStyles.panel} aria-label={tx("MCP servers")}>
        <strong><T>Configured MCP servers</T></strong>
        {trusted ? <DraftMcpList provider={provider} /> : <p><T>Open a trusted project to see configured MCP servers.</T></p>}
      </section>
    </aside>
  );
}

type ConfiguredServer = Pick<McpServer, "id" | "name" | "enabled" | "agents">;

function DraftMcpList({ provider }: { provider: string }) {
  const [servers, setServers] = useState<ConfiguredServer[] | "failed" | null>(null);
  useEffect(() => {
    let active = true;
    void call(commands.agentMcpList()).then(
      (rows) => {
        if (active) setServers(rows.map(({ id, name, enabled, agents }) => ({ id, name, enabled, agents })));
      },
      () => { if (active) setServers("failed"); },
    );
    return () => { active = false; };
  }, []);
  if (servers === null) return <p role="status"><T>Reading MCP configuration…</T></p>;
  if (servers === "failed") return <p role="status"><T>Couldn’t read MCP configuration.</T></p>;
  const applicable = servers.filter(({ agents }) => !agents?.length || agents.includes(provider));
  if (!applicable.length) return <p><T>No MCP servers configured for this agent.</T></p>;
  return (
    <ul>{applicable.map(({ id, name, enabled }) => (
      <li key={id}><span>{name}</span>{!enabled && <small><T>Disabled</T></small>}</li>
    ))}</ul>
  );
}

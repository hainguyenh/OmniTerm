import { useId, useMemo, useState } from "react";
import type { AgentTask, ExternalSession } from "@/bindings";
import { executeAction } from "@/platform/actions";
import { useTx } from "@/platform/i18n";
import { basename } from "@/platform/project";
import { Icon, IconButton, SearchField, Spinner, T, Tabs, Toggle, tooltipAttrs } from "@/ui";
import { age, providerIcon } from "./model";
import { isBoundProfile, matchesNamedProfile, verifiedDefaultProfile } from "./profileIdentity";
import { confirm } from "@/workbench/messages";
import { renameUnkept } from "./renameChat";
import {
  deleteProfileSession,
  deleteTask,
  importProfileSession,
  importProfileSessionTask,
  openTask,
  useAgents,
} from "./store";
import { webSupports } from "../../../web/webMode";
import { useProfileSessions } from "./useProfileSessions";
import styles from "./SessionHistory.module.css";

type SortOrder = "recent" | "name";
/** An OmniTerm task, or a session of this profile run in a terminal that no task holds yet. */
type Row = { lastUsed: number; title: string; key: string } & (
  | { task: AgentTask; session?: never }
  | { session: ExternalSession; task?: never }
);

/** Normalize Windows spelling, not directory names: NTFS can be case-sensitive
 * per directory, and an SMB host may be case-sensitive. */
export function historyFolderKey(path: string): string {
  if (/^(?:[a-z]:[\\/]|\\\\)/i.test(path)) {
    return path.replace(/\\/g, "/").replace(/\/+$/, "").replace(/^[A-Z]:/, (drive) => drive.toLowerCase());
  }
  return path.replace(/\/+$/, "") || "/";
}

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
function compareRows(a: Row, b: Row, order: SortOrder) {
  const byTime = b.lastUsed - a.lastUsed;
  const byTitle = byName.compare(a.title, b.title);
  return (order === "recent" ? byTime || byTitle : byTitle || byTime) || a.key.localeCompare(b.key);
}

/** The existing workspace subscription is the only source. No CLI imports or profile switching. */
export function SessionHistory({ root, members, profileBindingKey }: {
  root: string;
  members: readonly string[];
  profileBindingKey?: string | null;
}) {
  const tx = useTx();
  const prefix = useId();
  const tasks = useAgents((s) => s.tasks);
  const opened = useAgents((s) => s.lastOpened);
  const providers = useAgents((s) => s.providers);
  const loaded = useAgents((s) => s.loaded);
  const error = useAgents((s) => s.error);
  const profile = useAgents((s) => s.draft.profileId ?? null);
  const provider = useAgents((s) => s.draft.provider);
  const [all, setAll] = useState(false);
  const [order, setOrder] = useState<SortOrder>("recent");
  const [query, setQuery] = useState("");
  const [includeUnknown, setIncludeUnknown] = useState(false);
  const [importing, setImporting] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  /** Folders the user opened or closed; the rest follow the default. */
  const [toggled, setToggled] = useState<ReadonlyMap<string, boolean>>(new Map());
  const terminal = useProfileSessions(provider, profile, profileBindingKey, query, loaded && !error);
  const scope = all ? "all" : "folder";
  const names = useMemo(() => new Map(providers.map((p) => [p.id, p.name])), [providers]);
  const { groups, hasUnverified } = useMemo(() => {
    const folders = new Map((all && members.length ? members : [root]).filter(Boolean)
      .map((folder) => [historyFolderKey(folder), folder]));
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const groups = new Map<string, Row[]>();
    let hasUnverified = false;
    for (const task of tasks.values()) {
      const folder = folders.get(historyFolderKey(task.projectRoot ?? task.cwd));
      if (!folder) continue;
      if (profile === null) {
        if (!verifiedDefaultProfile(task)) {
          // A named alias with no binding is just as unknown as a legacy import.
          if (isBoundProfile(task)) continue;
          hasUnverified = true;
          if (!includeUnknown) continue;
        }
      } else if (!matchesNamedProfile(task, provider, { profileId: profile, profileBindingKey })) {
        continue;
      }
      const text = [task.title, task.provider, names.get(task.provider), folder].join(" ").toLowerCase();
      if (!words.every((word) => text.includes(word))) continue;
      const rows = groups.get(folder) ?? [];
      const lastUsed = Math.max(opened.get(task.id) ?? 0, task.updatedMs ?? 0, task.createdMs ?? 0);
      rows.push({ task, lastUsed, title: task.title, key: task.id });
      groups.set(folder, rows);
    }
    // The backend already searched these. In All they keep any folder they ran in: a terminal
    // session of this profile may belong to a project outside this workspace.
    for (const session of terminal.sessions ?? []) {
      if (!session.cwd) continue;
      const folder = folders.get(historyFolderKey(session.cwd)) ?? (all ? session.cwd : undefined);
      if (!folder) continue;
      const rows = groups.get(folder) ?? [];
      rows.push({ session, lastUsed: session.updatedMs ?? 0, title: session.title, key: `session:${session.sessionId}` });
      groups.set(folder, rows);
    }
    for (const rows of groups.values()) rows.sort((a, b) => compareRows(a, b, order));
    const ordered = [...groups].sort(([a, left], [b, right]) =>
      (order === "recent" ? right[0]!.lastUsed - left[0]!.lastUsed : 0) || byName.compare(a, b) || a.localeCompare(b),
    );
    return { groups: ordered, hasUnverified };
  }, [all, members, root, query, tasks, terminal.sessions, profile, provider, profileBindingKey, opened, order, names, includeUnknown]);

  async function importSession(session: ExternalSession) {
    setImporting(session.sessionId);
    setImportError(null);
    try {
      await importProfileSession(session.provider, session.sessionId, profile, binding);
      terminal.drop(session.sessionId);
    } catch (failure) {
      setImportError(failure instanceof Error ? failure.message : tx("Could not open this session."));
    } finally {
      setImporting(null);
    }
  }

  async function renameTerminalSession(session: ExternalSession) {
    setImportError(null);
    try {
      const kept = await renameUnkept(session.title, () =>
        importProfileSessionTask(session.provider, session.sessionId, profile, binding),
      );
      if (kept) terminal.drop(session.sessionId);
    } catch (failure) {
      setImportError(failure instanceof Error ? failure.message : tx("Could not open this session."));
    }
  }

  const binding = profile === null ? null : profileBindingKey ?? null;
  const agentName = (id: string) => names.get(id) ?? id;

  async function deleteSessions(sessions: ExternalSession[]) {
    setImportError(null);
    for (const session of sessions) {
      try {
        await deleteProfileSession(session.provider, session.sessionId, profile, binding);
        terminal.drop(session.sessionId);
      } catch (failure) {
        setImportError(failure instanceof Error ? failure.message : tx("Could not delete this session."));
        return;
      }
    }
  }

  async function removeSession(session: ExternalSession) {
    const ok = await confirm({
      title: "Delete Terminal Session",
      message: tx`Delete “${session.title || tx("Untitled session")}”? Its transcript is removed from ${agentName(session.provider)}'s history for good and it can't be resumed.`,
      ok: "Delete",
      icon: "warning",
    });
    if (ok) await deleteSessions([session]);
  }

  async function removeFolder(name: string, rows: Row[]) {
    const taskIds = rows.flatMap(({ task }) => (task ? [task.id] : []));
    const sessions = rows.flatMap(({ session }) => (session ? [session] : []));
    // OmniTerm's own tasks alone keep the task delete dialog, with its worktree choice.
    if (!sessions.length) return void executeAction("agents.deleteTasks", taskIds);
    const ok = await confirm({
      title: "Delete Sessions",
      message: tx`Delete ${rows.length} sessions in ${name}? ${sessions.length} terminal transcripts are removed from the agent's history for good. Files the sessions changed, and worktree folders, are kept.`,
      ok: "Delete",
      icon: "warning",
    });
    if (!ok) return;
    for (const id of taskIds) {
      try {
        await deleteTask(id, false);
      } catch (failure) {
        setImportError(failure instanceof Error ? failure.message : tx("Could not delete this session."));
        return;
      }
    }
    await deleteSessions(sessions);
  }

  return (
    <section aria-label={tx("Previous sessions")} className={styles.history}>
      <Tabs
        variant="compact"
        aria-label="Session folders"
        panelIdPrefix={prefix}
        items={[
          { id: "folder", label: "Current folder" },
          { id: "all", label: "All", tooltip: tx("All workspace folders for this profile") },
        ]}
        activeId={scope}
        onSelect={(id) => {
          if (id !== scope) setIncludeUnknown(false);
          setAll(id === "all");
        }}
      />
      <div className={styles.tools}>
        <SearchField type="search" aria-label="Search sessions" placeholder="Search sessions" value={query}
          onChange={setQuery} className={styles.search} />
        <div role="group" aria-label={tx("Sort sessions")} className={styles.order}>
          {(["recent", "name"] as const).map((value) => (
            <IconButton
              key={value}
              icon={value === "recent" ? "history" : "sort"}
              title={value === "recent" ? "Recent" : "Name"}
              iconSize={14}
              pressed={order === value}
              onClick={() => setOrder(value)}
            />
          ))}
        </div>
      </div>
      {hasUnverified && (
        <Toggle
          aria-label={tx("Include unverified sessions")}
          label={tx("Include unverified sessions")}
          checked={includeUnknown}
          onChange={setIncludeUnknown}
        />
      )}
      {hasUnverified && includeUnknown && <p><T>Older sessions may not have a recorded profile. Showing them does not link them to this profile.</T></p>}
      <div role="tabpanel" id={prefix + "-panel-" + scope} aria-labelledby={prefix + "-tab-" + scope}
        className={styles.results}>
        {importError && <p role="alert">{importError}</p>}
        {terminal.error && <p className={styles.note}>{terminal.error}</p>}
        {!loaded ? <p role="status" className={styles.loading}><span aria-hidden="true"><Spinner size={12} /></span><T>Loading sessions…</T></p> : error ? (
          <p role="alert"><T>Could not load sessions.</T></p>
        ) : !groups.length && terminal.sessions === null && !query.trim() ? (
          <p role="status" className={styles.loading}><span aria-hidden="true"><Spinner size={12} /></span><T>Loading sessions…</T></p>
        ) : !groups.length ? (
          <p role="status">{query.trim() ? tx("No matching sessions") : tx("No sessions for this profile.")}</p>
        ) : groups.map(([path, rows], index) => {
          // The first folder starts open; a search opens every folder so no match is hidden.
          const open = toggled.get(path) ?? (index === 0 || query.trim() !== "");
          const name = basename(historyFolderKey(path)) || path;
          const listId = `${prefix}-folder-${index}`;
          return (
          <div key={path} role="group" aria-label={path}>
            <h3 className={`${styles.heading} ${styles.line}`}>
              <button type="button" className={styles.folder} {...tooltipAttrs(path, undefined, true)} aria-expanded={open}
                aria-controls={listId} onClick={() => setToggled((map) => new Map(map).set(path, !open))}>
                <Icon name={open ? "chevron-down" : "chevron-right"} size={14} />
                <Icon name="folder" size={14} />
                <span>{name}</span>
                {all && name !== path && <span className={styles.detail}>{path}</span>}
                <span className={styles.count}>{rows.length}</span>
              </button>
              <IconButton icon="trash" size="small" className={styles.remove}
                title={tx`Delete ${rows.length} sessions in ${name}…`}
                onClick={() => void removeFolder(name, rows)} />
            </h3>
            <div id={listId} hidden={!open}>
            {open && rows.map(({ task, session, lastUsed, key }) => session ? (
              <div className={styles.line} key={key}>
              <button type="button" className={styles.row} {...tooltipAttrs(session.title, undefined, true)}
                disabled={importing !== null} aria-busy={importing === session.sessionId || undefined}
                onClick={() => void importSession(session)}>
                {importing === session.sessionId ? <Spinner size={14} /> : <Icon name={providerIcon(session.provider)} size={14} />}
                <span className={styles.title}>{session.title || tx("Untitled session")}</span>
                <span className={styles.unknown} {...tooltipAttrs(tx("Run in a terminal; opening it continues the conversation here"), undefined, true)}><T>Terminal</T></span>
                <span className={styles.detail}>{names.get(session.provider) ?? session.provider}</span>
                <span className={styles.age} {...tooltipAttrs(lastUsed ? new Date(lastUsed).toLocaleString() : undefined, undefined, true)}>
                  {lastUsed ? age(lastUsed) : "—"}
                </span>
              </button>
              {webSupports("agent_rename") && (
                <IconButton icon="edit" size="small" className={styles.remove} disabled={importing !== null}
                  title={tx`Rename “${session.title || tx("Untitled session")}”…`}
                  onClick={() => void renameTerminalSession(session)} />
              )}
              <IconButton icon="trash" size="small" className={styles.remove} disabled={importing !== null}
                title={tx`Delete “${session.title || tx("Untitled session")}”…`}
                onClick={() => void removeSession(session)} />
              </div>
            ) : (
              <div className={styles.line} key={key}>
                <button type="button" className={styles.row} {...tooltipAttrs(task.title, undefined, true)} onClick={() => openTask(task.id)}>
                  <Icon name={providerIcon(task.provider)} size={14} />
                  <span className={styles.title}>{task.title || tx("Untitled session")}</span>
                  {!verifiedDefaultProfile(task) && !isBoundProfile(task) && <span className={styles.unknown}><T>Unknown profile</T></span>}
                  <span className={styles.detail}>{names.get(task.provider) ?? task.provider}</span>
                  <span className={styles.age} {...tooltipAttrs(lastUsed ? new Date(lastUsed).toLocaleString() : undefined, undefined, true)}>
                    {lastUsed ? age(lastUsed) : "—"}
                  </span>
                </button>
                {webSupports("agent_rename") && (
                  <IconButton icon="edit" size="small" className={styles.remove}
                    title={tx`Rename “${task.title || tx("Untitled session")}”…`}
                    onClick={() => void executeAction("agents.renameTask", task.id)} />
                )}
                <IconButton icon="trash" size="small" className={styles.remove}
                  title={tx`Delete “${task.title || tx("Untitled session")}”…`}
                  onClick={() => void executeAction("agents.deleteTasks", [task.id])} />
              </div>
            ))}
            </div>
          </div>
          );
        })}
        {query.trim() && terminal.sessions === null && (
          <p className={styles.loading}><span aria-hidden="true"><Spinner size={12} /></span><T>Searching older sessions…</T></p>
        )}
      </div>
    </section>
  );
}

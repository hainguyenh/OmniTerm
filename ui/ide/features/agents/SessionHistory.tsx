import { useId, useMemo, useState } from "react";
import type { AgentTask } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { basename } from "@/platform/project";
import { Icon, IconButton, SearchField, T, Tabs, Toggle } from "@/ui";
import { age, providerIcon } from "./model";
import { isBoundProfile, matchesNamedProfile, verifiedDefaultProfile } from "./profileIdentity";
import { openTask, useAgents } from "./store";
import styles from "./SessionHistory.module.css";

type SortOrder = "recent" | "name";
interface Row {
  task: AgentTask;
  lastUsed: number;
}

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
  const byTitle = byName.compare(a.task.title, b.task.title);
  return (order === "recent" ? byTime || byTitle : byTitle || byTime) || a.task.id.localeCompare(b.task.id);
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
      rows.push({ task, lastUsed });
      groups.set(folder, rows);
    }
    for (const rows of groups.values()) rows.sort((a, b) => compareRows(a, b, order));
    const ordered = [...groups].sort(([a, left], [b, right]) =>
      (order === "recent" ? right[0]!.lastUsed - left[0]!.lastUsed : 0) || byName.compare(a, b) || a.localeCompare(b),
    );
    return { groups: ordered, hasUnverified };
  }, [all, members, root, query, tasks, profile, provider, profileBindingKey, opened, order, names, includeUnknown]);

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
        {!loaded ? <p role="status"><T>Loading sessions…</T></p> : error ? (
          <p role="alert"><T>Could not load sessions.</T></p>
        ) : !groups.length ? (
          <p role="status">{query.trim() ? tx("No matching sessions") : tx("No sessions for this profile.")}</p>
        ) : groups.map(([path, rows]) => (
          <div key={path} role="group" aria-label={path}>
            <h3 title={path} className={styles.folder}>
              <Icon name="folder" size={14} />
              <span>{basename(path) || path}</span>
              {all && <span className={styles.detail}>{path}</span>}
            </h3>
            {rows.map(({ task, lastUsed }) => (
              <button type="button" className={styles.row} key={task.id} title={task.title} onClick={() => openTask(task.id)}>
                <Icon name={providerIcon(task.provider)} size={14} />
                <span className={styles.title}>{task.title || tx("Untitled session")}</span>
                {!verifiedDefaultProfile(task) && !isBoundProfile(task) && <span className={styles.unknown}><T>Unknown profile</T></span>}
                <span className={styles.detail}>{names.get(task.provider) ?? task.provider}</span>
                <span className={styles.age} title={lastUsed ? new Date(lastUsed).toLocaleString() : undefined}>
                  {lastUsed ? age(lastUsed) : "—"}
                </span>
              </button>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

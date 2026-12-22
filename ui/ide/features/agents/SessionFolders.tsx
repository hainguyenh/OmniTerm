import { useCallback, useEffect, useState } from "react";
import type { SessionFolder, SessionFolderStatus, SessionStoreKind } from "@/bindings";
import { call, commands } from "@/platform/ipc";
import { useTx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { IconButton, T, tooltipAttrs } from "@/ui";
import { folderName } from "./externalGroups";
import styles from "./ExternalSessionHistory.module.css";
import { webSupports } from "../../../web/webMode";

const KIND_NAMES: Record<SessionStoreKind, string> = { claude: "Claude Code", codex: "Codex" };

async function pickFolder(title: string): Promise<string | null> {
  const { open } = await import("@/platform/dialog");
  const picked = await open({ directory: true, multiple: false, title });
  const path = Array.isArray(picked) ? picked[0] : picked;
  return path ?? null;
}

/**
 * Folders the user added to read sessions from, beside the default places. The backend checks
 * each one when it is saved (an absolute path to a Claude Code `projects/` or Codex `sessions/`
 * store) and again when it is used, so a folder that no longer qualifies is shown with its problem.
 */
export function SessionFolders({ onChange }: { onChange: () => void }) {
  const tx = useTx();
  const [folders, setFolders] = useState<SessionFolderStatus[]>([]);
  const [picked, setPicked] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    void call(commands.agentSessionFolders()).then(setFolders, () => setFolders([]));
  }, []);
  useEffect(load, [load]);

  async function save(next: SessionFolder[]) {
    setBusy(true);
    setError(null);
    try {
      const settings = await call(commands.settingsSet("global", "agents.sessionFolders", JSON.stringify(next)));
      useProject.setState({ settings });
      setPicked(null);
      load();
      onChange();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : tx("Could not save the folder."));
    } finally {
      setBusy(false);
    }
  }

  async function choose() {
    setError(null);
    const path = await pickFolder(tx("Add session folder"));
    if (path) setPicked(path);
  }

  const saved: SessionFolder[] = folders.map(({ kind, path }) => ({ kind, path }));

  // Which folders are read is a desktop setting.
  if (!webSupports("settings_set")) return null;
  return (
    <div className={styles.folders}>
      <div className={styles.row}>
        <span className={styles.description} {...tooltipAttrs(tx("Claude Code or Codex profile folders kept outside the default places (~/.claude, ~/.codex)"), undefined, true)}>
          <T>Profile folders</T>
        </span>
        {picked === null && (
          <IconButton
            icon="plus"
            title="Add a Claude Code or Codex profile folder to read sessions from"
            size="small"
            disabled={busy}
            onClick={() => void choose()}
          />
        )}
      </div>
      {folders.length > 0 && (
        <ul className={styles.rows} aria-label={tx("Added session folders")}>
          {folders.map((folder) => (
            <li key={`${folder.kind}:${folder.path}`} className={styles.row}>
              <div className={styles.description}>
                <span {...tooltipAttrs(folder.path, undefined, true)}>{folderName(folder.path)}</span>
                <small {...tooltipAttrs(folder.error ?? folder.path, undefined, true)}>
                  {KIND_NAMES[folder.kind]}
                  {folder.error && ` · ${folder.error}`}
                </small>
              </div>
              <IconButton
                icon="trash"
                title="Remove"
                size="small"
                disabled={busy}
                onClick={() => void save(saved.filter((row) => row.kind !== folder.kind || row.path !== folder.path))}
              />
            </li>
          ))}
        </ul>
      )}
      {picked !== null && (
        <div className={styles.row}>
          <span className={styles.description} {...tooltipAttrs(picked, undefined, true)}>{picked}</span>
          {(["claude", "codex"] as const).map((kind) => (
            <IconButton
              key={kind}
              icon={`agent-${kind}`}
              title={tx`Add as ${KIND_NAMES[kind]}`}
              size="small"
              disabled={busy}
              onClick={() => void save([...saved, { kind, path: picked }])}
            />
          ))}
          <IconButton icon="close" title="Cancel" size="small" disabled={busy} onClick={() => { setPicked(null); setError(null); }} />
        </div>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

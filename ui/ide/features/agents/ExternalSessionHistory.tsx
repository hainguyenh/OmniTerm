import { useEffect, useMemo, useState } from "react";
import type { ExternalSession } from "@/bindings";
import { call, commands } from "@/platform/ipc";
import { useTx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { Icon, IconButton, SearchField, Spinner, T, copyText, tooltipAttrs } from "@/ui";
import { age, providerIcon } from "./model";
import { folderName, groupByFolder } from "./externalGroups";
import { SessionFolders } from "./SessionFolders";
import { renameUnkept } from "./renameChat";
import { importExternalSession, importSessionTask } from "./store";
import { webSupports } from "../../../web/webMode";
import styles from "./ExternalSessionHistory.module.css";

function sessionKey(session: ExternalSession) {
  return JSON.stringify([session.provider, session.source, session.sessionId]);
}

const PROVIDER_NAMES: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex",
  agy: "Antigravity",
};
const UUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;

export function ExternalSessionHistory() {
  const tx = useTx();
  const [search, setSearch] = useState("");
  const [request, setRequest] = useState({ query: "", revision: 0 });
  const [sessions, setSessions] = useState<ExternalSession[] | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const currentRoot = useProject((s) => s.project?.root ?? null);
  const groups = useMemo(() => groupByFolder(sessions ?? [], currentRoot), [sessions, currentRoot]);

  useEffect(() => {
    let active = true;
    void call(commands.agentExternalSessions(request.query || null)).then(
      (rows) => { if (active) setSessions(rows); },
      () => {
        if (active) {
          setSessions(null);
          setError(tx("Could not load sessions from other apps."));
        }
      },
    ).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [request, tx]);

  function reload() {
    setLoading(true);
    setError(null);
    setCopied(null);
    setRequest((current) => ({ ...current, revision: current.revision + 1 }));
  }

  const imported = (session: ExternalSession) =>
    setSessions((current) => current?.filter((row) => row.provider !== session.provider || row.sessionId !== session.sessionId) ?? null);

  async function renameOne(session: ExternalSession) {
    setError(null);
    try {
      const kept = await renameUnkept(session.title, () =>
        importSessionTask(session.provider, session.sessionId, session.configDir),
      );
      if (kept) imported(session);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : tx("Could not import this session."));
    }
  }

  async function actOnSession(session: ExternalSession) {
    const key = sessionKey(session);
    setError(null);
    if (session.provider === "agy") {
      if (!UUID.test(session.sessionId)) return;
      const value = session.source === "cli" ? `agy --conversation ${session.sessionId}` : session.sessionId;
      try {
        await copyText(value);
        setCopied(key);
      } catch {
        setError(tx("Could not copy to the clipboard."));
      }
      return;
    }
    setImporting(key);
    try {
      await importExternalSession(session.provider, session.sessionId, session.configDir);
      imported(session);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : tx("Could not import this session."));
    } finally {
      setImporting(null);
    }
  }

  return (
    <section className={styles.panel} aria-label={tx("Sessions from other apps")}>
      <form className={styles.search} onSubmit={(event) => {
        event.preventDefault();
        setLoading(true);
        setError(null);
        setCopied(null);
        setRequest((current) => ({ query: search.trim(), revision: current.revision + 1 }));
      }}>
        <SearchField type="search" aria-label="Search external sessions" placeholder="Search external sessions"
          value={search} onChange={setSearch} />
        <IconButton type="submit" icon="search" title="Search" disabled={loading || importing !== null} />
      </form>
      {loading && <p role="status" className={styles.loading}><span aria-hidden="true"><Spinner size={12} /></span><T>Loading sessions from other apps…</T></p>}
      {error && <p role="alert">{error}</p>}
      {!loading && sessions?.length === 0 && <p><T>No sessions found.</T></p>}
      {!loading && groups.length > 0 && (
        <ul className={styles.list}>
          {groups.map((group) => (
            <li key={group.key} className={styles.group}>
              <h4 className={styles.folder} {...tooltipAttrs(group.path, undefined, true)}>
                {group.path ? folderName(group.path) : <T>Other</T>}
              </h4>
              <ul className={styles.rows}>
                {group.sessions.map((session) => {
                  const key = sessionKey(session);
                  const antigravity = session.provider === "agy";
                  const desktop = session.source === "desktop";
                  const provider = PROVIDER_NAMES[session.provider] ?? session.provider;
                  return (
                    <li key={key} className={styles.row}>
                      <Icon name={providerIcon(session.provider)} size={16} />
                      <div className={styles.description}>
                        <span {...tooltipAttrs(session.title, undefined, true)}>{session.title}</span>
                        <small {...tooltipAttrs(session.sessionId, undefined, true)}>
                          {provider}
                          {session.source && <> · <T>{desktop ? "Desktop" : "CLI"}</T></>}
                          {(session.updatedMs ?? 0) > 0 && ` · ${age(session.updatedMs ?? 0)}`}
                        </small>
                      </div>
                      {!antigravity && webSupports("agent_rename") && (
                        <IconButton
                          icon="edit"
                          title={tx`Rename “${session.title}”…`}
                          size="small"
                          disabled={importing !== null}
                          onClick={() => void renameOne(session)}
                        />
                      )}
                      <IconButton
                        icon={copied === key ? "check" : antigravity ? "copy" : "download"}
                        title={copied === key ? "Copied" : antigravity ? (desktop ? "Copy session ID" : "Copy resume command") : "Import into OmniTerm"}
                        size="small"
                        disabled={importing !== null}
                        aria-busy={importing === key || undefined}
                        onClick={() => void actOnSession(session)}
                      />
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
      {!loading && sessions?.some((row) => row.provider === "agy" && row.source === "desktop") && (
        <p className={styles.hint}>
          <T>To continue an Antigravity Desktop session in the CLI, run /resume in agy, then find the session on the Other tab and import a copy.</T>
        </p>
      )}
      <SessionFolders onChange={reload} />
    </section>
  );
}

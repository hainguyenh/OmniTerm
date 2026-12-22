/** Asks how far a rewind goes: the conversation alone, or the project's files as well. */
import { useState } from "react";
import { commands, type AgentRewindFile, type AgentRewindFiles, type AgentTask } from "@/bindings";
import { tx } from "@/platform/i18n";
import { basename, relativeDir } from "@/platform/project";
import { call } from "@/platform/ipc";
import { ask } from "@/workbench/messages";
import { Checkbox, tooltipAttrs } from "@/ui";
import { isBusy } from "./model";
import styles from "./RewindDialog.module.css";

/** `files`: the ones to put back, by path in the repository; `null` leaves every file as it is. */
export interface RewindChoice {
  files: string[] | null;
}

/** What putting the file back does to it, not what happened to it since. */
function effect(file: AgentRewindFile): string {
  if (file.kind === "added" || file.kind === "untracked") return tx("Will be deleted");
  return file.kind === "deleted" ? tx("Will be brought back") : tx("Changes will be undone");
}

function FileChoice({
  cwd,
  files,
  selected,
  onChange,
}: {
  cwd: string;
  files: AgentRewindFile[];
  selected: ReadonlySet<string>;
  onChange: (selected: ReadonlySet<string>) => void;
}) {
  const [ticked, setTicked] = useState(selected);
  const update = (next: ReadonlySet<string>) => {
    setTicked(next);
    onChange(next);
  };
  const toggle = (file: string, on: boolean) => {
    const next = new Set(ticked);
    if (on) next.add(file);
    else next.delete(file);
    update(next);
  };
  return (
    <div className={styles.files} role="group" aria-label={tx("Files to put back")}>
      {files.length > 1 && (
        <Checkbox
          checked={ticked.size === files.length}
          indeterminate={ticked.size > 0 && ticked.size < files.length}
          onChange={(on) => update(new Set(on ? files.map((f) => f.relPath) : []))}
          label={tx("All files")}
        />
      )}
      <div className={styles.list}>
        {files.map((file) => (
          <Checkbox
            key={file.relPath}
            className={styles.file}
            checked={ticked.has(file.relPath)}
            onChange={(on) => toggle(file.relPath, on)}
            label={
              <span className={styles.row} {...tooltipAttrs(file.relPath, undefined, true)}>
                <span className={styles.name}>{basename(file.path)}</span>
                <span className={styles.dir}>{relativeDir(cwd, file.path)}</span>
                <span className={styles.effect}>
                  {file.committed ? `${effect(file)} · ${tx("committed since")}` : effect(file)}
                </span>
              </span>
            }
          />
        ))}
      </div>
    </div>
  );
}

/** Resolves `null` when cancelled. */
export async function askRewind(task: AgentTask, turn: number): Promise<RewindChoice | null> {
  let kept: AgentRewindFiles | null = null;
  let failure: string | null = null;
  try {
    kept = await call(commands.agentRewindFiles(task.id, turn));
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
  }
  const files = kept?.files ?? [];
  // What a commit holds may be someone else's work (a pull, another branch): opt in.
  let selected: ReadonlySet<string> = new Set(files.filter((f) => !f.committed).map((f) => f.relPath));
  const none = failure
    ? tx`The files can't be put back: ${failure}`
    : !kept
      ? tx("Only the conversation can go back: the project's files weren't kept when this message was sent.")
      : tx("No files that can be put back changed since this message.");
  const { button } = await ask({
    title: "Rewind Conversation",
    icon: "warning",
    width: 560,
    body: (
      <>
        <p>
          {turn === 0
            ? // Dropping the first turn leaves no conversation to keep: the agent starts over.
              tx("This clears the entire conversation and starts a fresh agent session. The message returns to the message box.")
            : tx("This message and everything after it are removed. The message returns to the message box.")}
        </p>
        {files.length > 0 ? (
          <>
            <p>
              {tx(
                "These files changed since the message was sent. Ticked files go back to how they were then, and any edits of yours in them since are lost too.",
              )}
            </p>
            <FileChoice cwd={task.cwd} files={files} selected={selected} onChange={(next) => (selected = next)} />
          </>
        ) : (
          <p>{none}</p>
        )}
        {!!kept?.skipped && <p>{tx`Changed files too large to put back: ${kept.skipped}`}</p>}
        {files.length > 0 && isBusy(task.status) && (
          <p>{tx("The agent is still working. Files it changes from now on are not put back.")}</p>
        )}
      </>
    ),
    // Without a default button the platforms keep this order; Enter takes the safe choice.
    buttons: [
      { id: "cancel", label: "Cancel" },
      { id: "files", label: "Conversation & Files", disabled: files.length === 0 },
      { id: "conversation", label: "Conversation Only", autoFocus: true },
    ],
  });
  if (button === "conversation") return { files: null };
  return button === "files" ? { files: selected.size ? [...selected] : null } : null;
}

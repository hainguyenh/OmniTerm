/** Goes back to an earlier message: lists the user's messages and retracts the one picked. */
import { useRef, useState } from "react";
import type { AgentTask } from "@/bindings";
import { IconButton } from "@/ui";
import { canRetract, startsTurn } from "./model";
import { runReplyOperation } from "./replyActions";
import { askRewind } from "./rewindDialog";
import { RewindList } from "./RewindList";
import { rewindPoints, type RewindPoint } from "./rewindPoints";
import { retractFrom, useAgents } from "./store";

function rewind(id: string, { turn, entry }: RewindPoint) {
  return runReplyOperation(id, "Couldn't rewind the conversation", async () => {
    const current = useAgents.getState().tasks.get(id);
    if (!current) return;
    const choice = await askRewind(current, turn);
    // The task may have been paused or archived while the question was open.
    const task = useAgents.getState().tasks.get(id);
    if (!choice || !task || !canRetract(task)) return;
    await retractFrom(id, turn, entry.text, entry.images ?? [], choice.files);
  });
}

export function RewindMenu({ task }: { task: AgentTask }) {
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const hasMessages = useAgents((s) => !!s.entries.get(task.id)?.some(startsTurn));
  // Followed only while the list shows: a working agent changes the entries constantly.
  const entries = useAgents((s) => (open ? s.entries.get(task.id) : undefined));
  const disabled = !canRetract(task) || !hasMessages;
  // Paused while open: close for good instead of reopening on resume.
  if (open && disabled) setOpen(false);
  if (!task.capabilities?.rollback || task.status === "archived") return null;
  return (
    <>
      <IconButton
        ref={button}
        icon="history"
        title="Rewind"
        aria-haspopup="dialog"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      />
      {open && !disabled && (
        <RewindList
          anchor={button}
          points={entries ? rewindPoints(entries) : []}
          onClose={() => setOpen(false)}
          onPick={(point) => {
            setOpen(false);
            void rewind(task.id, point);
          }}
        />
      )}
    </>
  );
}

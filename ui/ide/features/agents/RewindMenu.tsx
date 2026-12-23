/** Goes back to an earlier message: lists the user's messages and retracts the one picked. */
import { useRef, useState } from "react";
import type { AgentEntry, AgentTask } from "@/bindings";
import { tx, useTx } from "@/platform/i18n";
import { IconButton, Menu, type MenuItem } from "@/ui";
import { canRetract, startsTurn, turnNumbers } from "./model";
import { runReplyOperation } from "./replyActions";
import { askRewind } from "./rewindDialog";
import { retractFrom, useAgents } from "./store";

type UserEntry = Extract<AgentEntry, { type: "user" }>;

/** The menu row truncates to its width; this bounds its tooltip for long prompts. */
const PREVIEW_LENGTH = 200;

function preview(entry: UserEntry): string {
  const line = entry.text.replace(/\s+/g, " ").trim() || entry.attachments.join(", ") || tx("Empty message");
  return line.length > PREVIEW_LENGTH ? `${line.slice(0, PREVIEW_LENGTH)}…` : line;
}

function rewind(id: string, turn: number, entry: UserEntry) {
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

function rewindItems(id: string, entries: AgentEntry[]): MenuItem[] {
  return [...turnNumbers(entries)].reverse().map(([index, turn]) => {
    const entry = entries[index] as UserEntry;
    return { id: String(turn), label: preview(entry), verbatim: true, run: () => void rewind(id, turn, entry) };
  });
}

export function RewindMenu({ task }: { task: AgentTask }) {
  const tx = useTx();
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
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      />
      <Menu
        open={open && !disabled}
        onClose={() => setOpen(false)}
        anchor={button}
        placement="bottom-end"
        items={entries ? rewindItems(task.id, entries) : []}
        aria-label={tx("Rewind")}
      />
    </>
  );
}

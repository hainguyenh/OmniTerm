/** The name the user gives a chat: from its header, the previous sessions or the lists. */
import type { AgentTask } from "@/bindings";
import { tx } from "@/platform/i18n";
import { promptInput } from "@/workbench/inputDialogs";
import { showError } from "@/workbench/messages";
import { renameTask } from "./store";

/** The answer of the rename dialog; `null` when it was cancelled or nothing changed. */
async function askName(current: string, hint: string): Promise<string | null> {
  const name = await promptInput({
    title: "Rename Agent Task",
    label: "Name",
    initial: current,
    okLabel: "Rename",
    hint,
    validate: () => null,
  });
  return name === null || name === current ? null : name;
}

const failed = (e: unknown) => showError(tx("Couldn't rename the task"), e instanceof Error ? e.message : String(e));

/** An empty name gives the chat its own title back. */
export async function renameChat(task: Pick<AgentTask, "id" | "title">): Promise<void> {
  const name = await askName(task.title, tx("Leave it empty to use the original name."));
  if (name !== null) await renameTask(task.id, name).catch(failed);
}

/**
 * Names a session no task holds yet. `keep` imports it, without opening it: the name lives with
 * the task. True once the session became one.
 */
export async function renameUnkept(title: string, keep: () => Promise<Pick<AgentTask, "id">>): Promise<boolean> {
  const name = await askName(title, tx("Renaming keeps this session in OmniTerm."));
  if (!name) return false;
  const task = await keep();
  await renameTask(task.id, name).catch(failed);
  return true;
}

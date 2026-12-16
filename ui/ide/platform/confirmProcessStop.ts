type ProcessKind = "terminal" | "agent" | "subagent" | "process" | "debug session";
type StopAction = "stop" | "suspend" | "interrupt" | "disconnect" | "close";

let pending = false;

/** Native modal works in detached terminals too, where there is no workbench overlay host. */
export function confirmProcessStop(kind: ProcessKind, name: string, action: StopAction = "stop"): Promise<boolean> {
  // Repeated hotkeys must neither queue prompts nor authorize another target.
  if (pending || typeof document === "undefined" || !document.body) return Promise.resolve(false);
  const dialog = document.createElement("dialog");
  if (typeof dialog.showModal !== "function") return Promise.resolve(false);
  pending = true;
  return new Promise((resolve) => {
    const title = document.createElement("h2");
    const body = document.createElement("p");
    const buttons = document.createElement("div");
    const no = document.createElement("button");
    const yes = document.createElement("button");
    title.id = "process-stop-title";
    body.id = "process-stop-body";
    title.textContent = ({ stop: "Stop", suspend: "Suspend", interrupt: "Interrupt", disconnect: "Disconnect", close: "Close" })[action]
      + " " + (kind === "terminal" && action === "interrupt" ? "terminal process" : kind) + "?";
    body.textContent = name ? "Target: " + name : "This may interrupt running work.";
    if (action === "close") body.textContent += " This will stop the shell and close its tab.";
    dialog.setAttribute("aria-labelledby", title.id);
    dialog.setAttribute("aria-describedby", body.id);
    dialog.className = "fixed inset-0 m-auto w-[min(90vw,420px)] rounded-xl border border-theme-border bg-theme-popup text-theme-fg p-5 shadow-2xl backdrop:bg-black/50";
    title.className = "text-base font-semibold";
    body.className = "my-4 break-words whitespace-pre-wrap max-h-[40vh] overflow-auto";
    buttons.className = "flex justify-end gap-3";
    no.textContent = "No";
    yes.textContent = "Yes";
    no.type = yes.type = "button";
    no.autofocus = true;
    no.className = "rounded border border-theme-border px-4 py-2";
    yes.className = "rounded bg-theme-error text-theme-accent-fg px-4 py-2";
    buttons.append(no, yes);
    dialog.append(title, body, buttons);
    const finish = (ok: boolean) => {
      if (!dialog.isConnected) return;
      if (dialog.open) dialog.close();
      dialog.remove();
      pending = false;
      resolve(ok);
    };
    yes.onclick = () => finish(true);
    no.onclick = () => finish(false);
    dialog.oncancel = dialog.onclose = () => finish(false);
    dialog.onkeydown = (event) => {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.preventDefault();
        finish(false);
      }
    };
    document.body.append(dialog);
    try {
      dialog.showModal();
      no.focus();
    } catch {
      finish(false);
    }
  });
}

/** Guard only user commands. Shutdown, cleanup and calls after approval must not prompt again. */
export async function requestProcessStop(name: string, stop: () => unknown): Promise<void> {
  if (await confirmProcessStop("process", name)) await stop();
}

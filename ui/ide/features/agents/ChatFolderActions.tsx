import { useLayoutEffect, useRef, useState } from "react";
import { tx } from "@/platform/i18n";
import { useRemote } from "@/platform/remote";
import { useProject } from "@/platform/project";
import { IconButton } from "@/ui";
import { notifications } from "@/workbench/contributions";
import { isToolWindowVisible, useToolWindowLayout } from "@/workbench/toolwindows/store";
import { omnitermActionId } from "../../../platform/omnitermActions";
import { openTerminalHere } from "../../../platform/terminalFolder";
import { SESSIONS_TOOL_WINDOW } from "../../../platform/toggleSessionsToolWindow";
import { canOpenChatTerminal, resolveChatTerminalFolder, type ChatTerminalTarget } from "./chatTerminalFolder";

/** The draft's selected project or the running chat's own checkout, never the globally active tab. */
export function ChatFolderActions({ target }: { target: ChatTerminalTarget }) {
  const project = useProject((s) => s.project);
  const remote = useRemote((s) => s.session);
  const allowed = canOpenChatTerminal(project, target);
  const folder = target.kind === "draft" ? target.folder : target.task.cwd;
  const id = target.kind === "task" ? target.task.id : null;
  const original = target.kind === "task" ? target.task.projectRoot : undefined;
  const isolation = target.kind === "task" ? target.task.isolation : undefined;
  const [checking, setChecking] = useState(false);
  const generation = useRef(0);
  const pending = useRef(false);
  useLayoutEffect(() => {
    setChecking(false);
    return () => {
      generation.current++;
      pending.current = false;
    };
  }, [project, remote, folder, id, original, isolation]);
  const open = async () => {
    if (!allowed || pending.current) return;
    pending.current = true;
    setChecking(true);
    const seq = ++generation.current;
    const current = () => generation.current === seq;
    const cwd = await resolveChatTerminalFolder(target, current);
    if (!current()) return;
    pending.current = false;
    setChecking(false);
    if (!openTerminalHere(cwd)) notifications().notify({
      level: "warning", title: tx("Cannot open a terminal for this chat"),
      body: tx("Open a trusted project and check that this chat’s folder is still available."),
      userInitiated: true,
    });
  };
  const shown = useToolWindowLayout(() => isToolWindowVisible(SESSIONS_TOOL_WINDOW));
  return (
    <>
      <IconButton
        icon="sidebar"
        title="Toggle Sessions Sidebar"
        action={omnitermActionId("toggleSidebar")}
        pressed={shown}
        data-tooltip-focus=""
      />
      <IconButton
        icon="terminal"
        aria-label="Open Terminal Here"
        title={allowed ? `Open Terminal Here · ${folder}` : "This chat has no trusted local folder"}
        disabled={!allowed}
        aria-busy={checking || undefined}
        aria-disabled={checking || undefined}
        data-tooltip-focus=""
        onClick={() => void open()}
      />
    </>
  );
}

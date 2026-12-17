import { useLayoutEffect, useRef } from "react";
import type { AgentBackgroundTask, AgentEntry, AgentTask, ProjectInfo } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { basename, projectFolder } from "@/platform/project";
import { Dialog } from "@/ui";
import styles from "./SessionInspection.module.css";

/** A workspace root is a private state directory, not the user's project. */
export function taskFolderName(task: Pick<AgentTask, "cwd" | "projectRoot">, project: ProjectInfo | null) {
  if (!project?.workspace) return null;
  const member = (path: string) => projectFolder(project, path.replaceAll("\\", "/"))?.name;
  return (task.projectRoot && member(task.projectRoot)) || member(task.cwd) ||
    (project.workspace.projects.length === 1 ? basename(project.workspace.projects[0]!) : null);
}

export function ChangesDivider() {
  const tx = useTx();
  const drag = useRef<{ x: number; width: number } | null>(null);
  const divider = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const handle = divider.current!;
    const pane = handle.parentElement!;
    const session = pane.parentElement!;
    const update = () => {
      handle.setAttribute("aria-valuemax", String(Math.max(160, session.clientWidth - 260)));
      handle.setAttribute("aria-valuenow", String(Math.max(160, pane.clientWidth)));
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(session);
    observer.observe(pane);
    return () => observer.disconnect();
  }, []);
  const resize = (handle: HTMLElement, width: number) => {
    const pane = handle.parentElement!;
    const room = pane.parentElement!.clientWidth;
    const bounded = Math.min(Math.max(width, 160), Math.max(160, room - 260));
    pane.style.setProperty("--changes-width", bounded + "px");
  };
  return (
    <div ref={divider} role="separator" aria-valuemin={160} aria-orientation="vertical" aria-label={tx("Resize changes pane")}
      tabIndex={0} className={styles.divider}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, width: e.currentTarget.parentElement!.getBoundingClientRect().width };
      }}
      onPointerMove={(e) => {
        if (drag.current && e.currentTarget.hasPointerCapture(e.pointerId)) {
          resize(e.currentTarget, drag.current.width + drag.current.x - e.clientX);
        }
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onKeyDown={(e) => {
        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
        e.preventDefault();
        resize(e.currentTarget, e.currentTarget.parentElement!.clientWidth + (e.key === "ArrowLeft" ? 16 : -16));
      }}
    />
  );
}

export function RunDetails({ selected, running, entries, close }: {
  selected: AgentBackgroundTask;
  running: AgentBackgroundTask[];
  entries?: AgentEntry[];
  close: () => void;
}) {
  const tx = useTx();
  const live = running.find((run) => run.id === selected.id);
  const run = live ?? selected;
  const entry = entries?.findLast((e) => e.type === "tool" && e.id === (run.toolUseId ?? run.id));
  const tool = entry?.type === "tool" && entry.kind === "execute" ? entry : null;
  return (
    <Dialog open onClose={close} title={tx("Run details")} width="min(90vw, 720px)"
      buttons={[{ label: tx("Close"), role: "cancel" }]}>
      <div className={styles.details}>
        <strong>{run.description || run.kind}</strong>
        <p role="status">{live ? tx("Running") : tx("No longer running")}</p>
        <strong>{tx("Command")}</strong>
        <pre>{run.command || tool?.title || tx("Command not reported")}</pre>
        <strong>{tx("Output")}</strong>
        <pre>{run.output || tool?.output || tx("No output reported yet")}</pre>
      </div>
    </Dialog>
  );
}

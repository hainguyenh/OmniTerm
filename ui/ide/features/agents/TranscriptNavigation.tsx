import { createContext, useCallback, useContext, useLayoutEffect, useRef, type ReactNode } from "react";
import type { AgentTask } from "@/bindings";
import { executeActionOrThrow } from "@/platform/actions";
import { call, commands } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { basename, useProject } from "@/platform/project";
import { editorService, notifications, registerProjectViewRoot } from "@/workbench/contributions";
import type { PathLink } from "./conversation";

const Navigation = createContext<((link: PathLink) => void) | undefined>(undefined);
export const useTranscriptNavigation = () => useContext(Navigation);

/** Each mounted chat owns its selection, including any worktree temporarily shown in Explorer. */
export function TranscriptNavigation({ task, children }: {
  task: Pick<AgentTask, "id" | "cwd" | "isolation">;
  children: ReactNode;
}) {
  const { id, cwd, isolation } = task;
  const generation = useRef(0);
  const dispose = useRef<(() => void) | undefined>(undefined);
  const root = useProject((s) => s.project?.root);
  useLayoutEffect(() => () => {
    generation.current++;
    dispose.current?.();
    dispose.current = undefined;
  }, [id, cwd, root, isolation]);
  const navigate = useCallback(async (link: PathLink) => {
    const seq = ++generation.current;
    const current = () => seq === generation.current && root === useProject.getState().project?.root;
    try {
      const target = await call(commands.fsResolveAgentPath(id, cwd, link.path));
      if (!current()) return;
      if (!target) throw new Error("Unresolved chat path");
      const [path, kind] = target;
      if (kind === "dir") {
        if (isolation === "worktree" && !dispose.current) {
          dispose.current = registerProjectViewRoot({
            id: `agentWorktree:${id}`, label: basename(cwd), icon: "folder", detail: tx("Worktree"), path: cwd,
          });
        }
        await executeActionOrThrow("navigate.selectInProjectView", path);
      } else if (kind === "file" && !link.path.endsWith("/")) {
        const selection = link.line === undefined ? undefined : { line: link.line, col: link.col ?? 0 };
        await editorService().openFile(path, { selection, focus: true, preview: false });
      } else throw new Error("Not a regular file or folder");
    } catch {
      if (current()) notifications().notify({
        level: "warning",
        title: tx("Cannot open this chat path"),
        body: tx("Check that the file or folder exists and that OmniTerm can read it."),
        userInitiated: true,
      });
    }
  }, [id, cwd, isolation, root]);
  return <Navigation.Provider value={navigate}>{children}</Navigation.Provider>;
}

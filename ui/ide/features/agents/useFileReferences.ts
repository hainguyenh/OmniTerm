import { useEffect, useState } from "react";
import { call, commands, nextRequestId, type FileMatch, type RequestId } from "@/platform/ipc";

export type FileItem = { kind: "file"; path: string; rel: string; dir: boolean };
interface Result {
  items: FileItem[];
  status: "loading" | "ready" | "limited" | "outside" | "error";
}
const pending: Result = { items: [], status: "loading" };
const empty: Result = { items: [], status: "ready" };

/** Only accept absolute results inside this checkout. Never substitute the
 * selected project for a sibling or trust a stale relative path. */
function inCheckout(root: string, row: FileMatch): FileMatch[] {
  const base = root.replace(/\/+$/, "") + "/";
  if (!row.path.startsWith(base)) return [];
  const relPath = row.path.slice(base.length).replace(/\/$/, "");
  if (relPath.split("/").some((part) => !part || part === "." || part === "..")) return [];
  return [{ ...row, relPath }];
}

async function lookup(root: string, task: string | null, raw: string, signal: AbortSignal): Promise<Result> {
  if (!root || raw.length > 1024) return { items: [], status: "error" };
  const typed = raw.replace(/\\/g, "/");
  // Never probe a parent, drive, network share or unrelated absolute path.
  // An absolute path in the selected project can use the same scoped search.
  const base = root.replace(/\/+$/, "") + "/";
  const drive = /^[A-Za-z]:/.test(typed);
  const absolute = typed.startsWith("/") || drive;
  const inside = drive ? typed.toLowerCase().startsWith(base.toLowerCase()) : typed.startsWith(base);
  if (typed.startsWith("//") || (absolute && !inside) || typed.split("/").includes("..")) {
    return { items: [], status: "outside" };
  }
  const query = absolute ? typed.slice(base.length) : typed;
  // Do not expose cached index hits: the task, trust, ignore rules or the
  // actual target behind an indexed name may have changed since indexing.
  const request: RequestId = nextRequestId();
  const cancel = () => void commands.cancelRequest(request).catch(() => {});
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const [matches, clipped] = await call(commands.findFileReferences(root, task, query, request));
    const items = matches.flatMap((row): FileItem[] =>
      inCheckout(root, row).map(({ path, relPath }) => ({
        kind: "file", path, rel: relPath, dir: row.relPath.endsWith("/"),
      })),
    );
    return { items, status: clipped ? "limited" : "ready" };
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

/** While a new request is debouncing, its predecessor is not selectable. */
export function useFileReferences(root: string, task: string | null, query: string | null): Result {
  const key = JSON.stringify([root, task, query]);
  const [result, setResult] = useState<{ key: string; value: Result } | null>(null);
  useEffect(() => {
    setResult(null);
    if (query === null) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void lookup(root, task, query, controller.signal)
        .catch((): Result => ({ items: [], status: "error" }))
        .then((value) => {
          if (!controller.signal.aborted) setResult({ key, value });
        });
    }, query ? 80 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, root, task, query]);
  return query === null ? empty : (result?.key === key ? result.value : pending);
}

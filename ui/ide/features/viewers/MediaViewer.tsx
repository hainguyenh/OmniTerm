/**
 * Plays a video or audio file in an editor tab. The webview cannot open project files by path, so
 * the file is read in ranges (the same reads the hex view uses, under the same path checks) into a
 * blob the player streams from. Files above the size cap are not loaded: the tab says so instead.
 */
import { useEffect, useState } from "react";
import { call, commands } from "@/platform/ipc";
import { tx } from "@/platform/i18n";
import { executeAction } from "@/platform/actions";
import { canRevealInFileManager, fileManagerName } from "@/platform/fileManager";
import type { EditorInput } from "@/workbench/contributions";
import { IconButton } from "@/ui";
import { formatSize, mediaOf } from "./fileKinds";
import { decodeBase64 } from "./hex";
import styles from "./Viewers.module.css";

/** Larger files would sit whole in memory: the tab offers to show them in the file manager instead. */
export const MAX_MEDIA_BYTES = 256 * 1024 * 1024;
/** One read; the backend caps a range at 1 MiB. */
const CHUNK_BYTES = 1024 * 1024;

type Loaded =
  | { state: "loading"; read: number; total: number | null }
  | { state: "ready"; url: string; total: number }
  | { state: "tooLarge"; total: number }
  | { state: "error"; message: string };

/** Reads `path` into a blob of type `mime`, reporting progress; stops early when `cancelled`. */
async function readBlob(
  path: string,
  total: number,
  mime: string,
  progress: (read: number) => void,
  cancelled: () => boolean,
): Promise<Blob | null> {
  const parts: Uint8Array[] = [];
  let offset = 0;
  while (offset < total) {
    if (cancelled()) return null;
    const range = await call(commands.fsReadRange(path, offset, CHUNK_BYTES));
    const bytes = decodeBase64(range.data);
    // A file that shrank while it was read ends here.
    if (bytes.length === 0) break;
    parts.push(bytes);
    offset += bytes.length;
    progress(offset);
  }
  return new Blob(parts as BlobPart[], { type: mime });
}

export function MediaViewer({ input }: { input: EditorInput }) {
  const path = input.path!;
  const media = mediaOf(path);
  const mime = media?.mime ?? null;
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading", read: 0, total: null });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!mime) return;
    let live = true;
    let url: string | null = null;
    setLoaded({ state: "loading", read: 0, total: null });
    (async () => {
      const probe = await call(commands.fsProbe(path));
      if (!live) return;
      if (probe.size > MAX_MEDIA_BYTES) {
        setLoaded({ state: "tooLarge", total: probe.size });
        return;
      }
      setLoaded({ state: "loading", read: 0, total: probe.size });
      const blob = await readBlob(
        path,
        probe.size,
        mime,
        (read) => live && setLoaded({ state: "loading", read, total: probe.size }),
        () => !live,
      );
      if (!live || !blob) return;
      url = URL.createObjectURL(blob);
      setLoaded({ state: "ready", url, total: probe.size });
    })().catch((e: unknown) => live && setLoaded({ state: "error", message: e instanceof Error ? e.message : String(e) }));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, mime, reload]);

  const name = path.slice(path.lastIndexOf("/") + 1);
  const info =
    loaded.state === "ready" || loaded.state === "tooLarge"
      ? formatSize(loaded.total)
      : loaded.state === "loading" && loaded.total
        ? tx`Loading ${formatSize(loaded.read)} of ${formatSize(loaded.total)}`
        : "";

  return (
    <div className={styles.root} data-testid="media-viewer">
      <div className={styles.toolbar} role="toolbar" aria-label={tx("Media player")}>
        <IconButton icon="refresh" size="small" title="Reload from Disk" onClick={() => setReload((n) => n + 1)} />
        <div className={styles.spacer} />
        <span className={styles.info}>{info}</span>
      </div>
      {!media ? (
        <div className={styles.message}>{tx("This file is not a video or audio file.")}</div>
      ) : loaded.state === "error" ? (
        <div className={styles.message}>{tx`Cannot play the file: ${loaded.message}`}</div>
      ) : loaded.state === "tooLarge" ? (
        <div className={styles.message}>
          {tx`${name} is ${formatSize(loaded.total)}, too large to play here.`}{" "}
          {canRevealInFileManager() && (
            <button
              type="button"
              className={styles.textButton}
              onClick={() => void executeAction("project.revealInFinder", path)}
            >
              {tx`Show in ${fileManagerName()}`}
            </button>
          )}
        </div>
      ) : loaded.state === "ready" ? (
        <div className={styles.media}>
          {media.type === "video" ? (
            <video
              src={loaded.url}
              controls
              className={styles.video}
              aria-label={name}
              onError={() => setLoaded({ state: "error", message: tx("the format is not supported") })}
            />
          ) : (
            <audio
              src={loaded.url}
              controls
              aria-label={name}
              onError={() => setLoaded({ state: "error", message: tx("the format is not supported") })}
            />
          )}
        </div>
      ) : (
        <div className={styles.message}>{tx("Loading…")}</div>
      )}
    </div>
  );
}

/**
 * The message box of the New Task page and of sessions: `@` file and folder references
 * (project index search), `/` agent commands, ↑ / ↓ history, pasted or dropped images, Shift+Tab to cycle
 * the agent's mode, Tab to take the agent's suggested message or to fill in the argument hint of the
 * command just typed. Its draft lives in the store under `id`.
 */
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import clsx from "clsx";
import type { AgentCommand, AgentConfigOption, AgentImage, SendKey, WhileRunning } from "@/bindings";
import { call, commands, isTauri } from "@/platform/ipc";
import { nativeDropPoint } from "@/platform/nativeDrop";
import { isRemoteWindow } from "@/platform/remote";
import { invokeLocal } from "@/platform/tauriCore";
import { useTx } from "@/platform/i18n";
import { formatBinding, isMacHost } from "@/platform/keymap";
import { basename } from "@/platform/project";
import { notifications, OWNS_FILE_DROP } from "@/workbench/contributions";
import {
  FILES_DRAG,
  Icon,
  IconButton,
  InlineTag,
  List,
  Popup,
  firstSelectable,
  listNavigate,
  fileIconName,
  registerDropTarget,
  tooltipAttrs,
} from "@/ui";
import {
  IMAGE_EXTENSIONS,
  MAX_IMAGE_BYTES,
  applyCompletion,
  argumentHint,
  atEdgeLine,
  resolveTyped,
  completionAt,
  imageFromDataUrl,
  matchCommands,
  mentionOf,
  messageTokens,
  modeOption,
  nextValue,
  recall,
  toPrompt,
  type Completion,
  type FileRef,
} from "./composerModel";
import { HOME, composerDraft, updateComposer, useAgents } from "./store";
import { ImagePreview, imageSrc } from "./ImagePreview";
import { useFileReferences, type FileItem } from "./useFileReferences";
import { useCompletionAnchor } from "./useCompletionAnchor";
import { useComposerGeometry } from "./useComposerGeometry";
import { useAgentSettings } from "./agentSettings";
import styles from "./Composer.module.css";
import { isImeKey } from "@/platform/ime";
import { attachBrowserFiles } from "./browserFiles";
import { isWeb, webSupports } from "../../../web/webMode";
import { useCoarsePointer, usePhoneBrowser } from "../../../web/useLayoutSize";

const MAX_PROMPT_HEIGHT = 280;

type Item =
  | FileItem
  | { kind: "command"; command: AgentCommand }
  | { kind: "section"; source: "command" | "skill" };

const isSection = (item: Item) => item.kind === "section";

export interface ComposerProps {
  /** Store key of the draft. */
  id: string;
  placeholder: string;
  /** Directory `@` references resolve in (the task's worktree, or the project root). */
  root: string;
  /** The project root the file index covers. */
  projectRoot: string;
  commands: readonly AgentCommand[];
  /** Sent messages, newest first. */
  history: readonly string[];
  /** The agent's guess at the next message: ghost text in an empty box, taken with Tab. */
  suggestion?: string;
  /** Settings; Shift+Tab cycles the mode one. */
  config: readonly AgentConfigOption[];
  onConfig?: (option: string, value: string) => void;
  /** `now`: send even while the agent works, into its turn (by default ⌘↵). */
  onSubmit: (now: boolean) => void;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Left of the bottom row: agent / model / mode pickers. */
  toolbar?: ReactNode;
  /** Usage indicators wrap separately from the pickers in a narrow session. */
  meters?: ReactNode;
  /** Figures at the top right inside the box, which step aside for the text. */
  stats?: ReactNode;
  /** Right of the bottom row: send / stop buttons. */
  actions?: ReactNode;
  className?: string;
}

/**
 * What a key press in the composer sends: "queue" waits for the turn to end, "now" goes into
 * it. The send key sends the way Settings › Agents › Chat says, with Shift (or the
 * modifier, when Enter sends) the other way; without the send key, Enter is a new line.
 */
export function sendKeyAction(
  e: { key: string; shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey?: boolean },
  sendWith: SendKey,
  whileRunning: WhileRunning,
): "queue" | "now" | null {
  if (e.key !== "Enter" || e.altKey) return null;
  const mod = e.metaKey || e.ctrlKey;
  let other: boolean;
  if (sendWith === "enter") {
    if (e.shiftKey) return null;
    other = mod;
  } else {
    if (!mod) return null;
    other = e.shiftKey;
  }
  return (whileRunning === "steer") !== other ? "now" : "queue";
}

/** The send keys in a placeholder are written for macOS; a browser names its own system's keys. */
function hostSendKeys(text: string): string {
  if (!isWeb() || isMacHost()) return text;
  return text.replace(/⌘(⇧?)↵/, (_, shift: string) => formatBinding(shift ? "Ctrl+Shift+Enter" : "Ctrl+Enter"));
}

export function Composer(props: ComposerProps) {
  const { id, root, projectRoot } = props;
  const tx = useTx();
  const draft = useAgents((s) => s.composers.get(id));
  const text = draft?.text ?? "";
  const images = draft?.images ?? [];
  const tokens = useMemo(() => messageTokens(text, draft?.files ?? []), [text, draft?.files]);
  const [preview, setPreview] = useState<AgentImage | null>(null);
  const ref = useRef<HTMLTextAreaElement>(null);
  const underlayRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const statsRef = useRef<HTMLDivElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const [completion, setCompletion] = useState<Completion | null>(null);
  const listId = useId();
  const fileSearch = useFileReferences(root, id === HOME ? null : id, completion?.kind === "file" ? completion.query : null);
  const [active, setActive] = useState(0);
  const composing = useRef(false);
  const recalled = useRef<{ index: number; stash: string }>({ index: -1, stash: "" });
  const { sendWith, whileRunning } = useAgentSettings();

  useEffect(() => {
    if (props.autoFocus) ref.current?.focus();
  }, [props.autoFocus]);

  const focus = useAgents((s) => (s.focus?.key === id ? s.focus.seq : 0));
  useEffect(() => {
    const el = ref.current;
    if (!focus || !el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
    el.scrollTop = el.scrollHeight;
  }, [focus]);

  const items: Item[] = useMemo(() => {
    if (!completion) return [];
    if (completion.kind === "file") return fileSearch.items;
    const out: Item[] = [];
    let source: "command" | "skill" | undefined;
    for (const command of matchCommands(props.commands, completion.query)) {
      const next = command.source ?? "command";
      if (source !== next) {
        source = next;
        out.push({ kind: "section", source });
      }
      out.push({ kind: "command", command });
    }
    return out;
  }, [completion, fileSearch.items, props.commands]);
  const activeIndex = items[active] && !isSection(items[active]!) ? active : firstSelectable(items, isSection);
  const open = !!completion && (completion.kind === "file" || items.length > 0);
  const completionAnchor = useCompletionAnchor(ref, open ? completion.to : null, text);
  const ghost =
    !text && !open && props.suggestion !== draft?.dismissedSuggestion ? props.suggestion : undefined;
  const ghostHintId = useId();
  // The argument hint of the command just typed: painted after the text, never part of it.
  const [dismissedHint, setDismissedHint] = useState<string>();
  // Dismissed for this text only: typed again later, the hint shows again.
  if (dismissedHint !== undefined && dismissedHint !== text) setDismissedHint(undefined);
  const argument = useMemo(() => argumentHint(text, props.commands), [text, props.commands]);
  const hint = !open && text !== dismissedHint ? argument : null;
  const painted = ghost ?? (hint ? `${hint.space}${hint.hint}` : undefined);
  // A phone or tablet browser has no Tab key.
  const phone = usePhoneBrowser();
  const touch = useCoarsePointer();
  const fillable = isWeb() && (phone || touch) ? hint : null;

  const placeholder = ghost ? "" : hostSendKeys(tx(props.placeholder));
  const syncLayout = useComposerGeometry(
    { box: boxRef, textarea: ref, underlay: underlayRef, stats: statsRef },
    MAX_PROMPT_HEIGHT,
    { text, ghost: painted, placeholder, images: images.length },
  );

  const setText = (value: string, caret?: number, restoreSelection = true) => {
    updateComposer(id, { text: value });
    const c = caret ?? value.length;
    setCompletion(composing.current ? null : completionAt(value, c));
    setActive(0);
    if (caret !== undefined && restoreSelection) {
      requestAnimationFrame(() => {
        ref.current?.focus();
        ref.current?.setSelectionRange(caret, caret);
      });
    }
  };

  /** Fills the hint in, selected: typing the argument replaces it. */
  const fillHint = () => {
    if (!hint) return;
    updateComposer(id, { text: hint.filled });
    setCompletion(null);
    requestAnimationFrame(() => {
      ref.current?.focus();
      ref.current?.setSelectionRange(hint.from, hint.filled.length);
    });
  };

  /** Enter or a click references the item; Tab on a folder keeps completing inside it. */
  const accept = (item: Item | undefined, descend = false) => {
    if (!item || item.kind === "section" || !completion) return;
    if (item.kind === "file") {
      const rel = item.dir ? `${item.rel}/` : item.rel;
      if (item.dir && descend) {
        // Keep quoted paths open for names containing whitespace. Tab only
        // navigates; a folder is not attached until explicitly accepted.
        const insert = mentionOf(rel).replace(/"$/, "");
        setText(text.slice(0, completion.from) + insert + text.slice(completion.to), completion.from + insert.length);
        return;
      }
      const current = composerDraft(id);
      const keep = current.files.filter((file) => file.rel !== rel);
      updateComposer(id, { files: [...keep, { path: item.path, rel } satisfies FileRef] });
      const next = applyCompletion(text, completion, mentionOf(rel));
      setText(next.text, next.caret);
    } else {
      // Inserted in place: the order of the message is kept, and the text is tagged
      // where it stands (see the underlay below the textarea).
      const next = applyCompletion(text, completion, `/${item.command.name}`);
      setText(next.text, next.caret);
    }
    setCompletion(null);
  };

  const [fileOver, setFileOver] = useState(false);

  /**
   * Adds paths as `@` references (a file or a folder), each once. Those outside the project
   * are left out unless the user picked them (`external`): they keep their full path.
   */
  const addPaths = useCallback(
    (paths: readonly string[], external = false) => {
      const current = composerDraft(id);
      const known = new Set(toPrompt(current).files);
      const files = current.files.filter((f) => known.has(f.path));
      const refs: FileRef[] = [];
      for (const raw of paths) {
        const source = resolveTyped("", raw.replace(/\\/g, "/"));
        const base = [root, projectRoot]
          .filter(Boolean)
          .map((path) => resolveTyped(path, "."))
          .find((path) => source === path || source.startsWith(`${path}/`));
        if (!(base || external) || !/^([\\/]|[A-Za-z]:[\\/])/.test(raw)) continue;
        // Not folded: a network share starts with two slashes.
        const full = raw.replace(/\\/g, "/");
        const rel = !base ? full : source === base ? "." : source.slice(base.length + 1);
        const path = base ? resolveTyped(root, rel) : full;
        if (known.has(path)) continue;
        known.add(path);
        refs.push({ path, rel });
      }
      if (!refs.length) return;
      const mentions = refs.map((r) => mentionOf(r.rel)).join(" ");
      const glue = current.text && !/\s$/.test(current.text) ? " " : "";
      updateComposer(id, { text: `${current.text}${glue}${mentions} `, files: [...files, ...refs] });
    },
    [id, root, projectRoot],
  );

  const addImages = useCallback(
    (list: AgentImage[]) => {
      if (list.length) updateComposer(id, { images: [...composerDraft(id).images, ...list] });
    },
    [id],
  );

  const fitsLimit = (name: string, size: number) => {
    if (size <= MAX_IMAGE_BYTES) return true;
    notifications().notify({ level: "warning", title: "Image too large", body: tx`${name} is over 5 MB.` });
    return false;
  };

  const readImageFiles = (picked: Iterable<File>) => {
    for (const file of picked) {
      if (!file.type.startsWith("image/") || !fitsLimit(file.name, file.size)) continue;
      const reader = new FileReader();
      reader.onload = () => {
        const image = typeof reader.result === "string" ? imageFromDataUrl(reader.result, file.name || "image") : null;
        if (image) addImages([image]);
      };
      reader.readAsDataURL(file);
    }
  };

  /** Any file from this computer: images are shown to the agent, other files referenced. */
  const pickFiles = async () => {
    const { open } = await import("@/platform/dialog");
    const picked = await open({ directory: false, multiple: true, title: tx("Attach Files") });
    const images: AgentImage[] = [];
    const paths: string[] = [];
    for (const path of picked ?? []) {
      const url = IMAGE_EXTENSIONS.test(path)
        ? await invokeLocal<string>("fs_read_image", { path }).catch(() => null)
        : null;
      const image = url ? imageFromDataUrl(url, basename(path.replace(/\\/g, "/"))) : null;
      // An image that can't be sent as one (its format, size or place) goes by its path.
      if (image && (image.data.length * 3) / 4 <= MAX_IMAGE_BYTES) images.push(image);
      else paths.push(path);
    }
    addImages(images);
    addPaths(paths, true);
  };
  // A browser picks with its own file input and sends what it picked to the desktop.
  const web = isWeb();
  const attachPicked = (picked: File[]) =>
    attachBrowserFiles(picked, MAX_IMAGE_BYTES, {
      image: (file) => readImageFiles([file]),
      paths: (paths) => addPaths(paths, true),
      failed: (name, reason) =>
        notifications().notify({ level: "error", title: tx`Cannot attach ${name}`, body: reason }),
    });
  // A remote window's agent can't open this computer's files: there only images can be sent.
  const anyFile = web ? webSupports("web_upload") : isTauri() && !isRemoteWindow();

  const pasteClipboardImage = async () => {
    if (!webSupports("clipboard_image")) return;
    const url = await call(commands.clipboardImage());
    const image = url ? imageFromDataUrl(url, "image") : null;
    if (image && fitsLimit("image", (image.data.length * 3) / 4)) addImages([image]);
  };

  // Files dropped from the OS onto the box: images are attached, other files referenced.
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    let disposed = false;
    void import("@tauri-apps/api/webview").then(({ getCurrentWebview }) =>
      getCurrentWebview()
        .onDragDropEvent((event) => {
          const p = event.payload;
          if (p.type !== "drop" || !p.paths.length) return;
          const box = boxRef.current?.getBoundingClientRect();
          const { x, y } = nativeDropPoint(p.position);
          if (!box || x < box.left || x > box.right || y < box.top || y > box.bottom) return;
          const paths: string[] = [];
          for (const path of p.paths) {
            if (IMAGE_EXTENSIONS.test(path)) {
              void invokeLocal<string>("fs_read_image", { path }).then((url) => {
                const image = imageFromDataUrl(url, basename(path));
                if (image) addImages([image]);
              });
            } else {
              paths.push(path);
            }
          }
          addPaths(paths);
        })
        .then((u) => {
          if (disposed) u();
          else unlisten = u;
        }),
    );
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [addPaths, addImages]);

  // Files and folders dragged from the Project view: the same `@` references.
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    return registerDropTarget(el, {
      accepts: (type) => type === FILES_DRAG,
      over: () => setFileOver(true),
      leave: () => setFileOver(false),
      drop: (data) => {
        setFileOver(false);
        addPaths(data.payload.split("\n").filter(Boolean));
      },
    });
  }, [addPaths]);

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (composing.current || isImeKey(e.nativeEvent)) return;
    const el = e.currentTarget;
    if (!e.altKey && !e.metaKey && !e.ctrlKey && el.selectionStart === el.selectionEnd) {
      const backward = e.key === "Backspace" || e.key === "ArrowLeft";
      const forward = e.key === "Delete" || e.key === "ArrowRight";
      if (backward || forward) {
        let offset = 0;
        // Only an accepted @file reference is one unit; a /skill is edited like any other text.
        for (const token of tokens) {
          const end = offset + token.value.length;
          const caret = el.selectionStart;
          if (token.kind === "file" && (backward ? caret > offset && caret <= end : caret >= offset && caret < end)) {
            e.preventDefault();
            if (e.key === "Backspace" || e.key === "Delete") {
              setText(text.slice(0, offset) + text.slice(end), offset);
            } else {
              const next = backward ? offset : end;
              el.setSelectionRange(
                e.shiftKey ? Math.min(caret, next) : next,
                e.shiftKey ? Math.max(caret, next) : next,
              );
            }
            setCompletion(null);
            return;
          }
          offset = end;
        }
      }
    }
    if (open) {
      if (items.length && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
        e.preventDefault();
        const next = listNavigate(e.key, { items, active: activeIndex, isSection, wrap: true });
        if (next !== null) setActive(next);
        return;
      }
      // Enter must not send an incomplete prompt while search is pending.
      // Explicit submit shortcuts and focus traversal keep their normal behavior.
      const picking = items.length && (e.key === "Enter" || e.key === "Tab");
      const loading = e.key === "Enter" && fileSearch.status === "loading";
      if ((picking || loading) && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        accept(items[activeIndex], e.key === "Tab");
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setCompletion(null);
        return;
      }
    }
    // Plain Tab and Escape are taken only while ghost text shows: otherwise they move focus.
    if (painted && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && (e.key === "Tab" || e.key === "Escape")) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        if (ghost) updateComposer(id, { dismissedSuggestion: ghost });
        else setDismissedHint(text);
      } else if (ghost) setText(ghost, ghost.length);
      else fillHint();
      return;
    }
    const send = sendKeyAction(e, sendWith, whileRunning);
    if (send) {
      e.preventDefault();
      if (!props.disabled) props.onSubmit(send === "now");
      recalled.current = { index: -1, stash: "" };
      return;
    }
    if (e.key === "Tab" && e.shiftKey) {
      const mode = modeOption(props.config);
      const value = mode && nextValue(mode);
      if (mode && value && props.onConfig) {
        e.preventDefault();
        props.onConfig(mode.id, value);
      }
      return;
    }
    if ((e.key === "ArrowUp" || e.key === "ArrowDown") && !e.altKey && !e.metaKey) {
      const dir = e.key === "ArrowUp" ? -1 : 1;
      const el = e.currentTarget;
      const r = recalled.current;
      // Only from an empty box or one showing a recalled message, with the caret on the edge line.
      const fresh = r.index === -1 ? text === "" : text === props.history[r.index];
      if (!fresh || !atEdgeLine(text, el.selectionStart, dir)) return;
      const next = recall(props.history, r.index, dir);
      if (next === null) return;
      e.preventDefault();
      if (r.index === -1) r.stash = text;
      r.index = next;
      const value = next === -1 ? r.stash : props.history[next]!;
      setText(value, value.length);
      setCompletion(null);
    }
  };

  return (
    <div
      ref={boxRef}
      className={clsx(styles.composer, fileOver && styles.fileOver, props.className)}
      {...OWNS_FILE_DROP}
      onClick={() => ref.current?.focus()}
    >
      {open && completionAnchor && (
        <Popup
          open
          anchor={completionAnchor}
          placement="bottom-start"
          autoFocus={false}
          restoreFocus={false}
          closeOnOutsideClick={false}
          onClose={() => setCompletion(null)}
          className={styles.popup}
          role="presentation"
        >
          {!items.length && (
            <div role="status" className={styles.searchHint}>
              {fileSearch.status === "loading" ? tx("Searching files…")
                : fileSearch.status === "outside" ? tx("Search inside this project. Use a relative path.")
                : fileSearch.status === "error" ? tx("File search unavailable. Check the folder and project trust.")
                  : fileSearch.status === "limited" ? tx("Search incomplete. Try a folder prefix.")
                    : tx("No matching files or folders. Try another name.")}
            </div>
          )}
          {items.length > 0 && <List
            id={listId}
            items={items}
            getKey={(item) =>
              item.kind === "section"
                ? `section:${item.source}`
                : item.kind === "file"
                  ? item.path
                  : `${item.command.source ?? "command"}:${item.command.name}`
            }
            isSection={isSection}
            renderSection={(item) => item.kind === "section" && tx(item.source === "skill" ? "Skills" : "Commands")}
            activeIndex={activeIndex}
            onActiveChange={setActive}
            onActivate={(item) => accept(item)}
            focusable={false}
            hoverSelects
            aria-label={tx(completion.kind === "file" ? "Files" : "Commands")}
            className={styles.items}
            renderItem={(item) =>
              item.kind === "section" ? null : item.kind === "file" ? (
                <>
                  <Icon name={item.dir ? "folder" : fileIconName(basename(item.rel), item.rel)} size={16} />
                  <span className={styles.itemName}>
                    {basename(item.rel)}
                    {item.dir && "/"}
                  </span>
                  <span className={styles.itemDetail}>{item.rel}</span>
                </>
              ) : (
                <>
                  <span className={styles.itemName}>/{item.command.name}</span>
                  {item.command.hint && <span className={styles.itemHint}>{item.command.hint}</span>}
                  <span className={styles.itemDetail}>{item.command.description}</span>
                </>
              )
            }
          />}
          {completion.kind === "file" && fileSearch.status !== "loading" && (
            <div className={styles.searchHint}>
              {fileSearch.status === "limited" && items.length > 0 && <span>{tx("Partial results · Narrow by folder")}</span>}
              {items.length > 0 && <span>{tx("↑↓ Select · Enter Attach · Tab Open folder")}</span>}
              <span>{tx("Esc Dismiss")}</span>
            </div>
          )}
        </Popup>
      )}
      {images.length > 0 && (
        <div className={styles.images} onClick={(e) => e.stopPropagation()}>
          {images.map((img, i) => (
            <span key={i} data-chip="" className={styles.image} {...tooltipAttrs(img.name, undefined, true)}>
              <button type="button" className={styles.previewImage} onClick={() => setPreview(img)}>
                <img src={imageSrc(img)} alt={img.name ?? tx("Image")} />
              </button>
              <button
                type="button"
                className={styles.removeImage}
                aria-label={tx("Remove Image")}
                onClick={() => updateComposer(id, { images: images.filter((_, j) => j !== i) })}
              >
                <Icon name="close" size={10} />
              </button>
            </span>
          ))}
          <ImagePreview image={preview} onClose={() => setPreview(null)} />
        </div>
      )}
      <div className={styles.field}>
        {/* The text is painted here with `@file` / `/skill` tags; the textarea above it
            keeps native editing, selection and the caret. */}
        <div ref={underlayRef} className={styles.underlay} data-ghost={painted ? "" : undefined} aria-hidden="true">
          {tokens.map((token, i) =>
            token.kind === "text" ? (
              <Fragment key={i}>{token.value}</Fragment>
            ) : (
              <InlineTag key={i} accent={token.kind === "command"}>
                {token.value}
              </InlineTag>
            ),
          )}
          {ghost && <span className={styles.suggestion}>{ghost}</span>}
          {hint && (
            <>
              {hint.space}
              <span className={styles.suggestion}>{hint.hint}</span>
            </>
          )}
          {"\u200b"}
        </div>
        <textarea
          ref={ref}
          className={styles.textarea}
          rows={2}
          spellCheck={false}
          autoCorrect="off"
          autoCapitalize="off"
          value={text}
          aria-label={tx("Message")}
          aria-autocomplete="list"
          aria-controls={open && items.length ? listId : undefined}
          aria-activedescendant={open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined}
          aria-describedby={painted ? ghostHintId : undefined}
          placeholder={placeholder}
          onChange={(e) => setText(e.target.value, e.target.selectionStart, false)}
          // The controlled text, not the event's value: closing the completion popup can emit a
          // stale select event with the old text.
          onSelect={(e) => setCompletion(composing.current ? null : completionAt(text, e.currentTarget.selectionStart))}
          onCompositionStart={() => {
            composing.current = true;
            setCompletion(null);
          }}
          onCompositionEnd={(e) => {
            composing.current = false;
            setCompletion(completionAt(e.currentTarget.value, e.currentTarget.selectionStart));
          }}
          onBlur={() => setCompletion(null)}
          onKeyDown={onKeyDown}
          onScroll={syncLayout}
          onPaste={(e) => {
            const pasted = [...e.clipboardData.files].filter((f) => f.type.startsWith("image/"));
            if (pasted.length) {
              e.preventDefault();
              readImageFiles(pasted);
            } else if (isTauri() && !e.clipboardData.types.length) {
              pasteClipboardImage().catch((error: unknown) =>
                notifications().notify({ level: "error", title: tx("Cannot insert image"), body: String(error) }),
              );
            }
          }}
        />
        {painted && (
          <span id={ghostHintId} hidden>
            {hint
              ? tx`Argument hint: ${hint.hint}. Press Tab to fill it in or Escape to dismiss it.`
              : tx`Suggested message: ${ghost}. Press Tab to use it or Escape to dismiss it.`}
          </span>
        )}
      </div>
      <div ref={statsRef} className={styles.stats} data-stats="">{props.stats}</div>
      <div className={styles.bar} onClick={(e) => e.stopPropagation()}>
        <div className={styles.toolbar}>{props.toolbar}</div>
        <div className={styles.actions}>
          {props.meters}
          <IconButton
            icon="at"
            title="Reference a File (@)"
            className={styles.composerButton}
            onClick={() => {
              const glue = text && !/\s$/.test(text) ? " " : "";
              setText(`${text}${glue}@`, text.length + glue.length + 1);
            }}
          />
          <IconButton
            icon={anyFile ? "paperclip" : "image"}
            title={anyFile ? "Attach Files" : "Attach Images"}
            data-tooltip-focus=""
            className={styles.composerButton}
            onClick={() => {
              if (web || !anyFile) return imageInput.current?.click();
              pickFiles().catch((error: unknown) =>
                notifications().notify({ level: "error", title: tx("Cannot attach the files"), body: String(error) }),
              );
            }}
          />
          <input
            ref={imageInput}
            type="file"
            accept={web && anyFile ? undefined : "image/png,image/jpeg,image/gif,image/webp"}
            multiple
            hidden
            onChange={(e) => {
              if (web && anyFile) void attachPicked([...(e.target.files ?? [])]);
              else readImageFiles(e.target.files ?? []);
              e.target.value = "";
            }}
          />
          {fillable && (
            // Keeps the focus, and with it a phone's keyboard, in the box.
            <button type="button" className={styles.fillHint} {...tooltipAttrs(fillable.hint, undefined, true)}
              onPointerDown={(e) => e.preventDefault()} onClick={fillHint}>
              {tx("Fill hint")}
            </button>
          )}
          <span className={styles.spacer} />
          {props.actions}
        </div>
      </div>
    </div>
  );
}

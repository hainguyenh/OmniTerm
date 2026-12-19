/** Reading an agent conversation: quoting, file links, turn times and finding text. */

import { ipcPath } from "@/platform/paths";

/** `text` as a Markdown quote for the composer, followed by an empty line to type in. */
export function quoteText(text: string): string {
  const lines = text.replace(/\s+$/, "").split("\n");
  return `${lines.map((l) => (l ? `> ${l}` : ">")).join("\n")}\n\n`;
}

/** Appends a quote to a draft, on its own paragraph. */
export function withQuote(draft: string, text: string): string {
  if (!draft.trim()) return quoteText(text);
  return `${draft.replace(/\s+$/, "")}\n\n${quoteText(text)}`;
}

export interface PathLink {
  /** Absolute path. */
  path: string;
  /** 0-based line and column, when the text names them. */
  line?: number;
  col?: number;
}

const DRIVE = /^[a-z]:\//i;
const POSITION = /(?::(\d{1,9})(?::(\d{1,9}))?|#L(\d{1,9}))$/;

/** Explicit links already have a label; unlike prose they can name an extensionless file. */
export function fileHref(href: string, cwd: string): PathLink | null {
  if (!href || href.length > 12_288) return null;
  try {
    const value = decodeURIComponent(href);
    if (value.startsWith("#")) return null;
    if (/^[a-z][a-z\d+.-]*:/i.test(value) && !/^[a-z]:[\\/]/i.test(value) &&
        !/^[\w@.-]+\.\w+:\d+(?::\d+)?$/.test(value)) return null;
    return localPath(value, cwd, true);
  } catch {
    return null;
  }
}

/** Lexical candidates only. The host checks the task and real path on activation, never on render. */
export function pathLink(text: string, cwd: string): PathLink | null {
  return localPath(text.trim(), cwd, false);
}

function localPath(text: string, cwd: string, explicit: boolean): PathLink | null {
  if (!text || text.length > 4096 || /[\p{Cc}\p{Cf}<>|"?*]/u.test(text)) return null;
  const root = ipcPath(cwd).replace(/\/$/, "");
  const win = DRIVE.test(root + "/");
  if (!cwd || (!win && !root.startsWith("/") && cwd !== "/")) return null;
  const position = POSITION.exec(text);
  const raw = position ? text.slice(0, position.index) : text;
  const value = win ? raw.replaceAll("\\", "/") : raw;
  const absolute = value.startsWith("/") || DRIVE.test(value);
  // Never accept device/UNC paths, URI schemes or NTFS streams.
  if (!value || value.startsWith("//") || value.includes("\\") || value.slice(DRIVE.test(value) ? 2 : 0).includes(":"))
    return null;
  if (!explicit) {
    if (/[;$&`]/.test(value) || /\s[./]/.test(value)) return null;
    if (!value.includes("/") && !/\.[\p{L}][\p{L}\d_-]*$/u.test(value) &&
        !/^(?:Dockerfile|Makefile|README|LICENSE|Cargo.lock)$/.test(value)) return null;
  }
  const prefix = root + "/";
  let base = prefix;
  let rel = value;
  // A relative path may climb out of the chat's folder, but never above the root.
  let depth = root.split("/").filter((segment) => segment && !/^[a-z]:$/i.test(segment)).length;
  if (absolute) {
    const normalized = win ? value.toLowerCase() : value;
    const inside = win ? prefix.toLowerCase() : prefix;
    if (normalized === inside.slice(0, -1)) rel = "";
    else if (normalized.startsWith(inside)) rel = value.slice(prefix.length);
    else {
      // Any local file may open; the host resolves and checks it on activation.
      // A path in the other platform's style cannot be one of this machine's.
      if (win !== DRIVE.test(value)) return null;
      base = win ? value.slice(0, 3) : "/";
      rel = value.slice(base.length);
      depth = 0;
    }
  }
  for (const segment of rel.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (--depth < 0) return null;
    } else depth++;
  }
  const link: PathLink = { path: base + rel.replace(/^\.\//, "") };
  const line = position?.[1] ?? position?.[3];
  if (line) link.line = Math.max(0, Number(line) - 1);
  if (position?.[2]) link.col = Math.max(0, Number(position[2]) - 1);
  return link;
}

/** `850ms`, `12s`, `1m 05s`, `2h 03m`. */
export function formatDuration(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))}ms`;
  const s = Math.floor(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, "0")}s`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** Clock time of a message: `14:03` today, else with the date. */
export function formatSentAt(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const time = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return new Date(now).toDateString() === d.toDateString()
    ? time
    : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`;
}

/** Start offsets of `query` in `text`, ignoring case; empty for an empty query. */
export function findAll(text: string, query: string): number[] {
  if (!query) return [];
  const hay = text.toLowerCase();
  const needle = query.toLowerCase();
  const out: number[] = [];
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) out.push(i);
  return out;
}

/** DOM ranges of `query` in the text under `root` (matches within one text node). */
export function findRanges(root: Node, query: string): Range[] {
  const out: Range[] = [];
  if (!query) return out;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    for (const at of findAll(node.textContent ?? "", query)) {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + query.length);
      out.push(range);
    }
  }
  return out;
}

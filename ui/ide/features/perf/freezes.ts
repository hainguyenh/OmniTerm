/**
 * Freeze recorder: notes each time this window's main thread was busy for more than FREEZE_MS,
 * and which code was running, in this computer's local storage. Nothing is sent anywhere.
 *
 * Only a bundle file name, a character position in it, a function name, the invoker type and
 * durations are kept. URLs, element ids, the `invoker` text and anything the app shows are never
 * stored.
 */
import { supportsEntryType } from "./events";

export const FREEZE_MS = 200;
export const MAX_FREEZES = 200;
const MAX_SCRIPTS = 3;
export const STORAGE_KEY = "omniterm.perf.freezes";
export const SAVE_DELAY_MS = 1000;

const MAX_MS = 3_600_000;
/** Far above 200 full records; anything longer was not written by the recorder. */
const MAX_STORED_CHARS = 500_000;
const MAX_DATE_MS = 8_640_000_000_000_000;

const INVOKER_TYPES = [
  "user-callback",
  "event-listener",
  "resolve-promise",
  "reject-promise",
  "classic-script",
  "module-script",
] as const;

export type InvokerType = (typeof INVOKER_TYPES)[number] | "other";

export interface FreezeScript {
  /** Bundle file name, without path or query; empty when unknown. */
  file: string;
  /** Character position of the function in `file`, to map a minified name to its source. */
  pos: number | null;
  fn: string;
  type: InvokerType;
  ms: number;
}

export interface Freeze {
  /** Epoch time at which the freeze began. */
  at: number;
  ms: number;
  blockingMs: number | null;
  /** False when the window was not visible for the whole freeze. */
  visible: boolean;
  /** The longest first. */
  scripts: FreezeScript[];
}

const FILE = /^\w[\w.-]{0,79}\.(?:[cm]?js|jsx|tsx?)$/;
const FUNCTION = /^(?:(?:async|bound|get|set) )?[A-Za-z_$][\w$]{0,63}$/;

const fields = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" ? (value as Record<string, unknown>) : {};

const millis = (value: unknown): number | null =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.min(Math.round(value), MAX_MS) : null;

const fileName = (value: unknown): string => (typeof value === "string" && FILE.test(value) ? value : "");

/** A position says where to look only together with its file. */
const charPosition = (value: unknown, file: string): number | null =>
  file && typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;

const functionName = (value: unknown): string => (typeof value === "string" && FUNCTION.test(value) ? value : "");

const invokerType = (value: unknown): InvokerType => INVOKER_TYPES.find((type) => type === value) ?? "other";

/** File name of a script the app itself served; empty for any other origin, `blob:` or `data:`. */
function bundleFile(source: unknown): string {
  if (typeof source !== "string") return "";
  try {
    const url = new URL(source);
    if (url.protocol !== location.protocol || url.host !== location.host) return "";
    return fileName(url.pathname.slice(url.pathname.lastIndexOf("/") + 1));
  } catch {
    return "";
  }
}

const longest = (scripts: FreezeScript[]) => scripts.sort((a, b) => b.ms - a.ms).slice(0, MAX_SCRIPTS);

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

function observedScript(raw: unknown): FreezeScript {
  const s = fields(raw);
  const file = bundleFile(s.sourceURL);
  return {
    file,
    pos: charPosition(s.sourceCharPosition, file),
    fn: functionName(s.sourceFunctionName),
    type: invokerType(s.invokerType),
    ms: millis(s.duration) ?? 0,
  };
}

function storedScript(raw: unknown): FreezeScript {
  const s = fields(raw);
  const file = fileName(s.file);
  const pos = charPosition(s.pos, file);
  return { file, pos, fn: functionName(s.fn), type: invokerType(s.type), ms: millis(s.ms) ?? 0 };
}

function storedFreeze(raw: unknown): Freeze | null {
  const f = fields(raw);
  const ms = millis(f.ms);
  if (typeof f.at !== "number" || !(f.at >= 0 && f.at <= MAX_DATE_MS) || ms === null || ms <= FREEZE_MS) return null;
  return {
    at: f.at,
    ms,
    blockingMs: millis(f.blockingMs),
    visible: f.visible === true,
    scripts: longest(list(f.scripts).map(storedScript)),
  };
}

/** Fields only long animation frames have; a long task carries neither. */
type FrameEntry = PerformanceEntry & { blockingDuration?: unknown; scripts?: unknown };

function observedFreeze(entry: FrameEntry, visible: boolean): Freeze {
  return {
    at: Math.round(Date.now() - (performance.now() - entry.startTime)),
    ms: millis(entry.duration) ?? 0,
    blockingMs: millis(entry.blockingDuration),
    visible,
    scripts: longest(list(entry.scripts).map(observedScript)),
  };
}

/** Recorded but not yet written. */
let pending: Freeze[] = [];
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function stored(): Freeze[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw || raw.length > MAX_STORED_CHARS) return [];
    return list(JSON.parse(raw))
      .slice(-MAX_FREEZES)
      .flatMap((value) => storedFreeze(value) ?? []);
  } catch {
    return [];
  }
}

/** Appends to what is stored (other windows write there too). */
function save() {
  clearTimeout(saveTimer);
  saveTimer = undefined;
  if (!pending.length) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify([...stored(), ...pending].slice(-MAX_FREEZES)));
    pending = [];
  } catch {
    // Storage refused: kept in memory and tried again with the next freeze.
  }
}

function add(freeze: Freeze) {
  pending = [...pending, freeze].slice(-MAX_FREEZES);
  saveTimer ??= setTimeout(save, SAVE_DELAY_MS);
}

/** The recorded freezes, oldest first. */
export function readFreezes(): Freeze[] {
  return [...stored(), ...pending].slice(-MAX_FREEZES);
}

export function clearFreezes(): void {
  pending = [];
  clearTimeout(saveTimer);
  saveTimer = undefined;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage refused: there is nothing else to remove.
  }
}

/** Starts recording and returns a stopper. Does no work until the browser reports a long frame. */
export function startFreezeRecorder(): () => void {
  // WebKit reports neither.
  const type = ["long-animation-frame", "longtask"].find(supportsEntryType);
  if (!type) return () => {};

  let visibleSince = document.visibilityState === "hidden" ? Infinity : 0;
  const onVisibility = () => {
    const hidden = document.visibilityState === "hidden";
    visibleSince = hidden ? Infinity : performance.now();
    if (hidden) save();
  };

  const observer = new PerformanceObserver((entries) => {
    if (document.visibilityState === "hidden") return;
    for (const entry of entries.getEntries()) {
      // A freeze that ended before the window was shown happened while it was hidden.
      if (!(entry.duration > FREEZE_MS) || entry.startTime + entry.duration <= visibleSince) continue;
      add(observedFreeze(entry, entry.startTime >= visibleSince));
    }
  });
  observer.observe({ type, buffered: true });
  document.addEventListener("visibilitychange", onVisibility);
  window.addEventListener("pagehide", save);

  return () => {
    observer.disconnect();
    document.removeEventListener("visibilitychange", onVisibility);
    window.removeEventListener("pagehide", save);
    save();
  };
}

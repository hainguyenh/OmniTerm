/** The options of the Git Log section of the settings: its checkboxes and their search labels. */
import type { LogOptions } from "./logOptions";

type Flag = { [K in keyof LogOptions]: LogOptions[K] extends boolean ? K : never }[keyof LogOptions];

export const LOG_OPTIONS: { key: Flag; label: string }[] = [
  { key: "compactRefs", label: "Show only the first reference" },
  { key: "tagNames", label: "Show tag names" },
  { key: "commitTimestamp", label: "Show commit time rather than author time" },
  { key: "refsOnLeft", label: "Show references on the left" },
  { key: "showLineStats", label: "Show lines added and deleted" },
];

export const LOG_COLUMNS: { key: Flag; label: string }[] = [
  { key: "showAuthor", label: "Author" },
  { key: "showHash", label: "Hash" },
  { key: "showDate", label: "Date" },
  { key: "showGitHubChecks", label: "GitHub Commit Checks" },
];

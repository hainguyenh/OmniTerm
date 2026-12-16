/**
 * Languages & Frameworks › Indexing: the project index and how long idle language servers
 * live. OmniTerm is used mostly through terminal agents, so both stay light by default:
 * an untrusted project is never indexed, and servers stop once their files are closed.
 */
import { useEffect, useId, useState } from "react";
import { Button, Input, T } from "@/ui";
import { SERVER_IDLE_MINUTES } from "@/platform/languageSettings";
import { GlobListEditor, Row } from "../components/Form";
import { useSetting } from "../components/context";
import { addBuildExcludes, ALL_SYMBOL_LANGUAGES, BUILD_EXCLUDES, INDEX_LIMITS, parseLanguageList } from "../model/indexSchema";
import type { PageSpec } from "./spec";
import { LANGUAGES_GROUP } from "./languages";
import styles from "../components/Form.module.css";

export const INDEXING_PAGE_ID = "languages.indexing";

/** `index.symbolLanguages` as a comma-separated list; saved as the user leaves the field. */
function SymbolLanguagesRow() {
  const [value, set] = useSetting<string[]>("index.symbolLanguages");
  const shown = (value ?? []).join(", ");
  const [draft, setDraft] = useState(shown);
  useEffect(() => setDraft(shown), [shown]);
  const id = useId();
  const commit = () => {
    const next = parseLanguageList(draft);
    if (next.join(", ") !== shown) set(next);
  };
  return (
    <Row
      label="Extract symbols for"
      htmlFor={id}
      help={`Language ids, comma-separated; "${ALL_SYMBOL_LANGUAGES}" for every language. Other files are still found by name.`}
    >
      <Input
        id={id}
        className={styles.text}
        value={draft}
        placeholder="typescript, rust, python"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
      />
    </Row>
  );
}

function IndexExclusionsRow() {
  const [exclude, set] = useSetting<string[]>("index.exclude");
  return (
    <Row
      label="Index exclusions"
      stacked
      help="Adds to File Types and Project Structure exclusions for indexing and search. Enter one glob per row without commas or leading !. Use **/name at any depth or /name at the root. The template keeps your patterns."
    >
      <GlobListEditor value={exclude} onChange={set} aria-label="Index exclusions" />
      <Button
        size="small"
        disabled={BUILD_EXCLUDES.every((pattern) => exclude.includes(pattern))}
        onClick={() => set(addBuildExcludes(exclude))}
      >
        <T>Add build template</T>
      </Button>
    </Row>
  );
}

export const INDEXING_PAGE: PageSpec = {
  id: INDEXING_PAGE_ID,
  title: "Indexing",
  group: LANGUAGES_GROUP,
  // Right before Language Servers (400).
  order: 399,
  projectScope: true,
  keywords: ["index", "indexing", "go to symbol", "go to file", "language server", "idle", "performance", "trust"],
  sections: [
    {
      title: "Project index",
      options: [
        {
          kind: "toggle",
          key: "index.enabled",
          label: "Index projects",
          hint: "Go to File, Go to Symbol and Find Usages need the index. A project in Restricted Mode is not indexed until you trust it. Applies when the project is opened again.",
        },
        {
          kind: "custom",
          label: "Index exclusions",
          keywords: ["build template", "exclude", "Cargo", "target", "node_modules", "dist", "glob"],
          component: IndexExclusionsRow,
        },
        { kind: "custom", label: "Extract symbols for", keywords: ["symbol languages"], component: SymbolLanguagesRow },
        {
          kind: "number",
          key: "index.scanDelayMs",
          label: "Start the first scan after",
          min: INDEX_LIMITS.scanDelayMs.min,
          max: INDEX_LIMITS.scanDelayMs.max,
          step: 500,
          integer: true,
          unit: "ms",
          help: "Lets the window finish starting before the index reads the project.",
        },
      ],
    },
    {
      title: "Language servers",
      options: [
        {
          kind: "number",
          key: "languages.serverIdleMinutes",
          label: "Stop an idle language server after",
          min: SERVER_IDLE_MINUTES.min,
          max: SERVER_IDLE_MINUTES.max,
          integer: true,
          unit: "min",
          help: "Counted from when its last file closes. 0 keeps servers running until the project closes.",
        },
      ],
    },
  ],
};

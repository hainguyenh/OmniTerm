/** Global / This project: which layer a page (or an OmniTerm section of one) edits. */
import clsx from "clsx";
import { useProject } from "@/platform/project";
import { Icon, T } from "@/ui";
import { tx } from "@/platform/i18n";
import { setPageScope, useSettingsDialog, type Scope } from "../model/staging";
import styles from "./SettingsDialog.module.css";

/** The scope in effect for `scopeKey`, and whether the other one can be chosen. */
export function useScope(scopeKey: string, projectScope?: boolean, defaultScope?: Scope) {
  const hasProject = useProject((s) => !!s.project);
  const newProjects = useSettingsDialog((s) => s.newProjects);
  const available = !!projectScope && hasProject && !newProjects;
  const chosen = useSettingsDialog((s) => s.scopes[scopeKey]) ?? defaultScope;
  const scope: Scope = available && chosen === "project" ? "project" : "global";
  return { scope, available, newProjects };
}

export function ScopeSwitch({ scopeKey, scope, label }: { scopeKey: string; scope: Scope; label?: string }) {
  const options: Array<[Scope, string]> = [
    ["global", "Global"],
    ["project", "This project"],
  ];
  const name = tx("Settings scope");
  return (
    <div className={styles.scope} role="radiogroup" aria-label={label ? `${name}: ${tx(label)}` : name}>
      {options.map(([value, option]) => (
        <button
          key={value}
          type="button"
          role="radio"
          aria-checked={scope === value}
          className={clsx(styles.scopeButton, scope === value && styles.scopeOn)}
          onClick={() => setPageScope(scopeKey, value)}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

export function ScopeNote({ text, className }: { text: string; className?: string }) {
  return (
    <div className={clsx(styles.scopeNote, className)}>
      <Icon name="info" size={14} />
      <T>{text}</T>
    </div>
  );
}

export const PROJECT_SCOPE_NOTE = "Saved in OmniTerm’s workspace database; overrides the global value.";

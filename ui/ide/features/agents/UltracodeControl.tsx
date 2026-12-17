import type { AgentConfigOption } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { Toggle, tooltipAttrs } from "@/ui";
import styles from "./Composer.module.css";

/** This switch is Claude's requested flag, not an indicator of workflow execution. */
export function UltracodeControl({ option, onChange }: {
  option: AgentConfigOption;
  onChange: (option: string, value: string) => void;
}) {
  const tx = useTx();
  if (option.id !== "claude_ultracode" || option.via !== "option" ||
    (option.current !== "off" && option.current !== "on") ||
    !["off", "on"].every((value) => option.values.some((v) => v.value === value))) return null;
  const label = tx("Request Ultracode");
  const help = option.description ?? tx("Ask Claude to plan workflows for substantive tasks from the next turn. The effort level stays the same.");
  return (
    <div className={styles.modeFooter} {...tooltipAttrs(help, undefined, true)}>
      <span>{label}</span>
      <Toggle
        checked={option.current === "on"}
        aria-label={label}
        onChange={(checked) => onChange(option.id, checked ? "on" : "off")}
      />
    </div>
  );
}

import type { AgentConfigOption } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { Select, tooltipAttrs } from "@/ui";
import { ConfigPickers } from "./ConfigPickers";
import styles from "./Composer.module.css";

const PROVIDER_DEFAULT = "__omniterm_provider_default__";
const draftCategories = [["model", "Model"], ["mode", "Mode"]] as const;

/** The blank composer has both controls even if an agent cannot advertise safe choices yet. */
export function DraftConfigPickers({ config, onChange, agentName, started = {} }: {
  config: readonly AgentConfigOption[];
  onChange: (id: string, value: string | null) => void;
  /** Names the unset choice: the agent's own default, such as "Codex default". */
  agentName: string;
  /**
   * The value an unset category starts with, when OmniTerm picks it rather than the agent. It is
   * shown as the selected choice, with no separate unset row, whenever the agent offers it.
   */
  started?: Partial<Record<(typeof draftCategories)[number][0], string>>;
}) {
  const tx = useTx();
  const unset = tx`${agentName} default`;
  const options = config.map((option) => {
    const category = draftCategories.find(([id]) => id === option.category)?.[0];
    if (!category) return option;
    const values = option.values.filter((value) => value.value !== PROVIDER_DEFAULT);
    const start = started[category];
    if (start && values.some((value) => value.value === start)) {
      return { ...option, current: option.current ?? start, values };
    }
    const fallback = { value: PROVIDER_DEFAULT, name: unset, description: null };
    return { ...option, current: option.current ?? PROVIDER_DEFAULT, values: [fallback, ...values] };
  });
  return (
    <>
      {draftCategories.filter(([category]) => !options.some((option) => option.category === category)).map(([category, name]) => (
        <span key={category} className={styles.configPicker} {...tooltipAttrs(tx("This agent did not report choices for this profile."), undefined, true)}>
          <Select variant="ghost" aria-label={tx(name)} value={null} options={[]} onChange={() => {}}
            placeholder={unset} disabled />
        </span>
      ))}
      <ConfigPickers config={options} onChange={(id, value) => onChange(id, value === PROVIDER_DEFAULT ? null : value)} />
    </>
  );
}

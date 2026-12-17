import type { AgentConfigOption } from "@/bindings";
import { useTx } from "@/platform/i18n";
import { Select } from "@/ui";
import { ConfigPickers } from "./ConfigPickers";
import styles from "./Composer.module.css";

const PROVIDER_DEFAULT = "__omniterm_provider_default__";
const draftCategories = [["model", "Model"], ["mode", "Mode"]] as const;

/** The blank composer has both controls even if an agent cannot advertise safe choices yet. */
export function DraftConfigPickers({ config, onChange }: {
  config: readonly AgentConfigOption[];
  onChange: (id: string, value: string | null) => void;
}) {
  const tx = useTx();
  const options = config.map((option) => {
    if (!draftCategories.some(([category]) => category === option.category)) return option;
    const fallback = { value: PROVIDER_DEFAULT, name: tx("Provider Default"), description: null };
    return { ...option, current: option.current ?? PROVIDER_DEFAULT, values: [fallback, ...option.values.filter((value) => value.value !== PROVIDER_DEFAULT)] };
  });
  return (
    <>
      {draftCategories.filter(([category]) => !options.some((option) => option.category === category)).map(([category, name]) => (
        <span key={category} className={styles.configPicker} title={tx("This agent did not report choices for this profile.")}>
          <Select variant="ghost" aria-label={tx(name)} value={null} options={[]} onChange={() => {}}
            placeholder={tx("Provider Default")} disabled />
        </span>
      ))}
      <ConfigPickers config={options} onChange={(id, value) => onChange(id, value === PROVIDER_DEFAULT ? null : value)} />
    </>
  );
}

/** Settings › Version Control › Git › Log: how the Git Log shows references, dates and columns. */
import { Section, Toggle } from "../settings/components/Form";
import { setLogOptions, useLogOptions } from "./logOptions";
import { LOG_COLUMNS, LOG_OPTIONS } from "./logSettingsOptions";

export function LogSettingsPage() {
  const o = useLogOptions();
  // Display options only: the log needs no reload.
  const flag = ({ key, label }: (typeof LOG_OPTIONS)[number]) => (
    <Toggle key={key} label={label} checked={o[key]} onChange={(v) => setLogOptions({ [key]: v })} />
  );
  return (
    <>
      <Section>{LOG_OPTIONS.map(flag)}</Section>
      <Section title="Visible columns">{LOG_COLUMNS.map(flag)}</Section>
    </>
  );
}

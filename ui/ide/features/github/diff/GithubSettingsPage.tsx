/**
 * Settings › Version Control › Git › GitHub (`GithubSettingsConfigurable`); accounts are gh's, so
 * only the pull request option is here. Applies at once, like the Log section.
 */
import { Section, Toggle } from "../../settings/components/Form";
import { setReviewDiffSettings, useReviewDiffSettings } from "./settings";

export function GithubSettingsPage() {
  const autoMarkViewed = useReviewDiffSettings((s) => s.autoMarkViewed);
  return (
    <Section>
      <Toggle
        label="Automatically mark opened files as viewed"
        checked={autoMarkViewed}
        onChange={(v) => setReviewDiffSettings({ autoMarkViewed: v })}
      />
    </Section>
  );
}

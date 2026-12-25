import { registerSettingsSection } from "@/features/settings/model/sections";
import { lazyComponent } from "@/ui";

/** The GitHub section of Version Control › Git. */
export function activateSettingsPages(): () => void {
  return registerSettingsSection({
    id: "vcs.github",
    page: "vcs.git",
    title: "GitHub",
    order: 6,
    keywords: ["pull request", "viewed", "review"],
    labels: ["Automatically mark opened files as viewed"],
    component: lazyComponent(() => import("./diff/GithubSettingsPage").then((m) => m.GithubSettingsPage)),
  });
}

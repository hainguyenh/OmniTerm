/**
 * The settings search index for Search Everywhere: every page plus the
 * option labels of the built-in pages, with the page's breadcrumb. On a sectioned page
 * the sections and their options are entries too, and lead to their section.
 */
import { useSettingsPages, type SettingsSearchEntry } from "@/workbench/contributions";
import { loadBuiltinPages } from "./dialog/LazySettingsDialog";
import { breadcrumb, buildPageTree, flatten } from "./model/pages";
import { sectionsOf, useSettingsSections } from "./model/sections";

let cached: { pages: unknown; sections: unknown; entries: SettingsSearchEntry[] } | null = null;

export async function settingsSearchEntries(): Promise<SettingsSearchEntry[]> {
  await loadBuiltinPages();
  const { optionLabels } = await import("./pages/registry");
  const pages = useSettingsPages.getState().pages;
  const sections = useSettingsSections.getState().sections;
  if (cached?.pages === pages && cached.sections === sections) return cached.entries;
  const tree = buildPageTree(pages.values());
  const entries: SettingsSearchEntry[] = [];
  for (const node of flatten(tree)) {
    const page = node.page;
    if (!page) continue;
    const path = breadcrumb(tree, node.key);
    entries.push({ pageId: page.id, title: page.title, path: path.slice(0, -1), keywords: page.keywords });
    const seen = new Set<string>();
    const option = (pageId: string, label: string, at: string[]) => {
      if (seen.has(label)) return;
      seen.add(label);
      entries.push({ pageId, title: label, path: at });
    };
    for (const section of sectionsOf(page.id, sections)) {
      const own = section.id === page.id;
      if (!own) entries.push({ pageId: section.id, title: section.title, path, keywords: [...(section.keywords ?? [])] });
      for (const label of section.labels ?? []) option(section.id, label, own ? path : [...path, section.title]);
    }
    for (const label of optionLabels(page.id)) option(page.id, label, path);
  }
  cached = { pages, sections, entries };
  return entries;
}

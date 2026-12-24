/**
 * OmniTerm: a settings page made of titled sections that different features contribute. A
 * section's id is also a link target: opening it shows the section's page, at the section.
 */
import type { ComponentType } from "react";
import { create } from "zustand";
import { matchesTerms, queryTerms } from "./pages";

export interface SettingsSectionContribution {
  /** Also what links use; the id of the page the section replaced, or the page's own id. */
  id: string;
  /** Id of the page the section is part of. */
  page: string;
  title: string;
  order: number;
  /** Extra words the section is found by. */
  keywords?: readonly string[];
  /** Further texts of the section for the dialog's search only (headings, choices). */
  searchTexts?: readonly string[];
  /** Option labels: searched, and each a Search Everywhere entry. */
  labels?: readonly string[];
  /** Offers its own Global / This project switch. */
  projectScope?: boolean;
  component: ComponentType;
}

export const useSettingsSections = create<{ sections: ReadonlyMap<string, SettingsSectionContribution> }>(() => ({
  sections: new Map(),
}));

export function registerSettingsSection(section: SettingsSectionContribution): () => void {
  useSettingsSections.setState((s) => ({ sections: new Map(s.sections).set(section.id, section) }));
  return () =>
    useSettingsSections.setState((s) => {
      if (s.sections.get(section.id) !== section) return s;
      const sections = new Map(s.sections);
      sections.delete(section.id);
      return { sections };
    });
}

/** The sections of `page`, in order. */
export function sectionsOf(page: string, all = useSettingsSections.getState().sections): SettingsSectionContribution[] {
  return [...all.values()].filter((s) => s.page === page).sort((a, b) => a.order - b.order);
}

const extraTexts = (s: SettingsSectionContribution) => [...(s.keywords ?? []), ...(s.searchTexts ?? [])];

/** Search texts of everything on a sectioned page. */
export function sectionTexts(page: string): string[] {
  return sectionsOf(page).flatMap((s) => [s.title, ...(s.labels ?? []), ...extraTexts(s)]);
}

/**
 * The section of `page` a search points at. One title, option or other text holding every word wins
 * over words spread across a section's texts, in that order.
 */
export function sectionMatching(page: string, query: string): string | null {
  const terms = queryTerms(query);
  if (!terms.length) return null;
  const sections = sectionsOf(page);
  const holds = (text: string) => matchesTerms([text], terms);
  const hit =
    sections.find((s) => holds(s.title)) ??
    sections.find((s) => s.labels?.some(holds)) ??
    sections.find((s) => extraTexts(s).some(holds)) ??
    sections.find((s) => matchesTerms([s.title, ...(s.labels ?? []), ...extraTexts(s)], terms));
  return hit?.id ?? null;
}

/** The page a link to a section opens, or null for an id that is not another page's section. */
export function sectionPage(id: string): string | null {
  const section = useSettingsSections.getState().sections.get(id);
  return section && section.page !== id ? section.page : null;
}

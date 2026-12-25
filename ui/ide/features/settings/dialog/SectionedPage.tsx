/** OmniTerm: a page of titled sections, each with its own scope, contributed by several features. */
import { useEffect, useMemo, useRef } from "react";
import { SettingsFormContext } from "@/workbench/contributions";
import { tx } from "@/platform/i18n";
import { PageContext, useSettingsFormFor } from "../components/context";
import { SearchLabel } from "../components/Form";
import { sectionsOf, useSettingsSections, type SettingsSectionContribution } from "../model/sections";
import { useSettingsDialog } from "../model/staging";
import { PageErrorBoundary } from "./PageErrorBoundary";
import { PROJECT_SCOPE_NOTE, ScopeNote, ScopeSwitch, useScope } from "./ScopeControls";
import styles from "./SectionedPage.module.css";

const TAKE_OVER = ["pointerdown", "wheel", "keydown", "touchstart"] as const;

/**
 * Keeps the section a link or a search named at the top while the sections above it load, until
 * the user acts; typing on in the search field goes back to it.
 */
function useScrollToSection(count: number) {
  const ref = useRef<HTMLDivElement>(null);
  const focus = useSettingsDialog((s) => s.focus);
  const query = useSettingsDialog((s) => s.query);
  useEffect(() => {
    const root = ref.current;
    const target = [...(root?.querySelectorAll<HTMLElement>("[data-section]") ?? [])].find(
      (el) => el.dataset.section === focus,
    );
    if (!root || !target) return;
    const scroll = () => target.scrollIntoView?.({ block: "start" });
    scroll();
    const observer = new ResizeObserver(scroll);
    observer.observe(root);
    const stop = () => observer.disconnect();
    TAKE_OVER.forEach((type) => window.addEventListener(type, stop, { capture: true, passive: true }));
    return () => {
      stop();
      TAKE_OVER.forEach((type) => window.removeEventListener(type, stop, { capture: true }));
    };
  }, [focus, query, count]);
  return ref;
}

function Part({ section }: { section: SettingsSectionContribution }) {
  // Staged under the page's id, so that its dirty mark and Reset cover every section.
  const { scope, available } = useScope(section.id, section.projectScope);
  const context = useMemo(() => ({ pageId: section.page, scope }), [section.page, scope]);
  const form = useSettingsFormFor(section.page, scope);
  const Body = section.component;
  const searched = useSettingsDialog((s) => !!s.query.trim() && s.focus === section.id);
  return (
    <section className={styles.part} data-section={section.id} aria-label={tx(section.title)}>
      <div className={styles.header} data-search-target={searched || undefined}>
        <h3 className={styles.title}>
          <SearchLabel text={section.title} />
        </h3>
        {available && <ScopeSwitch scopeKey={section.id} scope={scope} label={section.title} />}
      </div>
      {scope === "project" && <ScopeNote text={PROJECT_SCOPE_NOTE} className={styles.note} />}
      <PageContext.Provider value={context}>
        <SettingsFormContext.Provider value={form}>
          <PageErrorBoundary pageId={section.id}>
            <Body />
          </PageErrorBoundary>
        </SettingsFormContext.Provider>
      </PageContext.Provider>
    </section>
  );
}

export function SectionedPage({ pageId }: { pageId: string }) {
  const all = useSettingsSections((s) => s.sections);
  const sections = useMemo(() => sectionsOf(pageId, all), [pageId, all]);
  const ref = useScrollToSection(sections.length);
  return (
    <div ref={ref} className={styles.parts}>
      {sections.map((section) => (
        <Part key={section.id} section={section} />
      ))}
    </div>
  );
}

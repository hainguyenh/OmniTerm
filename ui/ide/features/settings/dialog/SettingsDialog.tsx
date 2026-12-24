/**
 * Settings (⌘,): search + page tree on the left, page host with breadcrumb and
 * scope switch on the right, OK / Cancel / Apply below (macOS: Cancel / Apply / OK).
 *
 * `SettingsLayout` renders inside `SettingsDialog`, the in-app modal over the workbench.
 */
import { useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import clsx from "clsx";
import { SettingsFormContext, useSettingsPages, type SettingsPageContribution } from "@/workbench/contributions";
import {
  Checkbox,
  Dialog,
  EmptyState,
  Icon,
  IconButton,
  SearchField,
  Spinner,
  SplitGroup,
  SplitHandle,
  SplitPanel,
  type DialogButton,
  T,
} from "@/ui";
import { PageContext, useSettingsFormFor } from "../components/context";
import { SearchLabel } from "../components/Form";
import { hasIdeSettings, setShowIdeSettings, useIdeSettings, withoutIdeGroups } from "../model/ideSettings";
import { breadcrumb, buildPageTree, filterPageTree, flatten, groupKey, type PageNode } from "../model/pages";
import { sectionMatching } from "../model/sections";
import {
  applySettings,
  closeSettings,
  pendingChanges,
  resetPage,
  selectPage,
  setQuery,
  settingsTitle,
  SSH_SETTINGS_PAGE,
  useSettingsDialog,
} from "../model/staging";
import { builtinSpec, pageLabels } from "../pages/registry";
import { PageErrorBoundary } from "./PageErrorBoundary";
import { PROJECT_SCOPE_NOTE, ScopeNote, ScopeSwitch, useScope } from "./ScopeControls";
import { SettingsTree, type SettingsTreeHandle } from "./SettingsTree";
import styles from "./SettingsDialog.module.css";
import { tx } from "@/platform/i18n";

/** Keys of the nodes above `key`, root first. */
function ancestorKeys(nodes: readonly PageNode[], key: string): string[] {
  for (const n of nodes) {
    if (n.key === key) return [];
    const sub = ancestorKeys(n.children, key);
    if (sub.length || n.children.some((c) => c.key === key)) return [n.key, ...sub];
  }
  return [];
}

function firstPage(nodes: readonly PageNode[]): string | null {
  const list = flatten(nodes).filter((n) => n.page);
  return (list.find((n) => n.matched) ?? list[0])?.key ?? null;
}

const APPEARANCE =
  "Customize IDE appearance and behavior: change themes and font size, configure system settings and notifications.";
const LANGUAGES = "Configure language servers, interpreters, SDKs and framework support.";
const BUILD = "Configure build tools, run configurations, debugger and deployment.";
const VERSION_CONTROL = "Configure the settings related to version control used in your project";

/** By title: the IDE's own group names, and the short ones OmniTerm's layout gives them. */
const GROUP_DESCRIPTIONS: Record<string, string> = {
  "Appearance & Behavior": APPEARANCE,
  General: APPEARANCE,
  Editor: "Configure code editing: completion, folding, tabs, fonts, colors, code style and inspections.",
  "Build, Execution, Deployment": BUILD,
  Run: BUILD,
  "Languages & Frameworks": LANGUAGES,
  Code: LANGUAGES,
  Agents: "Install coding agents and configure how they launch, chat and connect to the IDE.",
  Tools: "Configure external tools, terminal, database and other integrations.",
  "Version Control": VERSION_CONTROL,
  VCS: VERSION_CONTROL,
};

function GroupPage({ node }: { node: PageNode }) {
  const description = GROUP_DESCRIPTIONS[node.title];
  return (
    <div className={styles.groupPage}>
      {description && (
        <p className={styles.groupDescription} data-group-description="">
          <T>{description}</T>
        </p>
      )}
      <div className={styles.groupLinks}>
        {node.children.map((c) => (
          <button key={c.key} type="button" className={styles.groupLink} onClick={() => selectPage(c.key)}>
            <SearchLabel text={c.title} />
          </button>
        ))}
      </div>
    </div>
  );
}

function PageHost({
  node,
  page,
  crumbs,
  dirty,
  onReset,
  history,
}: {
  node: PageNode | undefined;
  page: SettingsPageContribution | undefined;
  crumbs: string[];
  dirty: boolean;
  onReset: () => void;
  history: { back?: () => void; forward?: () => void };
}) {
  const pageId = node?.key ?? "";
  const spec = page ? builtinSpec(page.id) : undefined;
  const scopeKey = spec?.scopeGroup ?? pageId;
  const { scope, available, newProjects } = useScope(
    scopeKey,
    spec?.projectScope ?? page?.projectScope,
    spec?.defaultScope,
  );
  // Where a project value is the norm, say what the global one is for.
  const globalNote = newProjects || (available && scope === "global" && spec?.defaultScope === "project");
  const ctx = useMemo(() => ({ pageId, scope }), [pageId, scope]);
  const form = useSettingsFormFor(pageId, scope);
  if (!node) return <EmptyState title="Nothing found" icon="search" />;
  const Body = page?.component;
  return (
    <PageContext.Provider value={ctx}>
      <SettingsFormContext.Provider value={form}>
        <div className={styles.pageHeader}>
          {/* Prototype `.sp-head`: the page title, then its parent path in muted text. */}
          <div className={styles.crumbs} aria-label={tx("Breadcrumb")}>
            <span className={styles.pageTitle}>
              <T>{crumbs[crumbs.length - 1] ?? ""}</T>
            </span>
            {crumbs.length > 1 && (
              <span className={styles.crumb}>{crumbs.slice(0, -1).map((c) => tx(c)).join(" › ")}</span>
            )}
          </div>
          {dirty && (
            <button type="button" className={styles.reset} onClick={onReset}>
              <T>Reset</T>
            </button>
          )}
          {available && !spec?.ownScopeSwitch && <ScopeSwitch scopeKey={scopeKey} scope={scope} />}
          <span className={styles.history}>
            <IconButton icon="arrow-left" title="Back" size="small" disabled={!history.back} onClick={history.back} />
            <IconButton
              icon="arrow-right"
              title="Forward"
              size="small"
              disabled={!history.forward}
              onClick={history.forward}
            />
          </span>
        </div>
        {scope === "project" && <ScopeNote text={PROJECT_SCOPE_NOTE} />}
        {globalNote && (
          <ScopeNote text="Saved to the global settings: used by new projects and by projects without their own value." />
        )}
        <div className={styles.pageBody}>
          <PageErrorBoundary pageId={pageId}>{Body ? <Body /> : <GroupPage node={node} />}</PageErrorBoundary>
        </div>
      </SettingsFormContext.Provider>
    </PageContext.Provider>
  );
}

export function SettingsDialog() {
  const open = useSettingsDialog((s) => s.open);
  if (!open) return null;
  return <SettingsDialogInner />;
}

function useSettingsTitle(): string {
  return useSettingsDialog((s) => settingsTitle(s.newProjects));
}

function SettingsDialogInner() {
  const treeRef = useRef<SettingsTreeHandle>(null);
  return (
    <Dialog
      open
      onClose={closeSettings}
      title={useSettingsTitle()}
      width={980}
      className={styles.dialog}
      footerStart={
        <>
          <NavigationTools treeRef={treeRef} />
          <SettingsStatus />
        </>
      }
      buttons={useSettingsButtons()}
    >
      <SettingsLayout treeRef={treeRef} />
    </Dialog>
  );
}

/** The page tree, and the part of it the list shows. */
function usePageTree() {
  const pages = useSettingsPages((s) => s.pages);
  const pageId = useSettingsDialog((s) => s.pageId);
  const query = useSettingsDialog((s) => s.query);
  const fullTree = useMemo(() => buildPageTree(pages.values()), [pages]);
  // OmniTerm: the IDE's groups are listed on request; a search still looks through all of them.
  const showIde = useIdeSettings((v) => v.shown) || !hasIdeSettings();
  const narrowed = !showIde && !query.trim();
  const tree = useMemo(
    () => (narrowed ? withoutIdeGroups(fullTree, pageId) : fullTree),
    [fullTree, narrowed, pageId],
  );
  return { fullTree, tree, showIde, query, pageId };
}

/** Search and list options for the page tree; in the footer, so that the tree gets the height. */
function NavigationTools({ treeRef }: { treeRef: RefObject<SettingsTreeHandle | null> }) {
  const { fullTree, tree, showIde, query, pageId } = usePageTree();
  const onQuery = (q: string) => {
    setQuery(q);
    const next = flatten(filterPageTree(q.trim() ? fullTree : tree, q, pageLabels));
    const all = flatten(tree);
    const current = all.find((n) => n.key === pageId) ?? all.find((n) => n.page);
    let shown = current?.key;
    if (q && current && !next.some((n) => n.key === current.key && n.matched)) {
      const first = firstPage(next);
      if (first) selectPage((shown = first));
    }
    // A page of sections: the search also goes to the one that holds what was typed.
    const section = shown ? sectionMatching(shown, q) : null;
    if (shown && section) selectPage(`${shown}#${section}`);
  };

  return (
    <>
      <SearchField
        data-autofocus
        className={styles.search}
        value={query}
        onChange={onQuery}
        placeholder={tx("Search settings")}
        aria-label="Search settings"
        onKeyDown={(e) => {
          // IDEA: Esc clears the filter before it closes the dialog; ↑/↓ move through the pages, focus stays here.
          if (e.key === "Escape" && query) {
            e.preventDefault();
            e.stopPropagation();
            onQuery("");
          } else if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !e.altKey && !e.metaKey && !e.ctrlKey) {
            e.preventDefault();
            treeRef.current?.moveSelection(e.key === "ArrowDown" ? 1 : -1);
          }
        }}
      />
      <div className={styles.treeTools}>
        {/* A search shows every match, so there is nothing to open or close. */}
        <span className={styles.treeButtons}>
          <IconButton
            icon="expand-all"
            title="Expand All"
            size="small"
            disabled={!!query.trim()}
            onClick={() => treeRef.current?.setAllOpen(true)}
          />
          <IconButton
            icon="collapse-all"
            title="Collapse All"
            size="small"
            disabled={!!query.trim()}
            onClick={() => treeRef.current?.setAllOpen(false)}
          />
        </span>
        {hasIdeSettings() && (
          <Checkbox
            className={styles.ideToggle}
            checked={showIde}
            onChange={setShowIdeSettings}
            label="Show IDE settings"
          />
        )}
      </div>
    </>
  );
}

/** Below this the page list goes above the page instead of beside it (phones). */
const NARROW = "(max-width: 640px)";

function watchNarrow(onChange: () => void) {
  const media = window.matchMedia?.(NARROW);
  media?.addEventListener("change", onChange);
  return () => media?.removeEventListener("change", onChange);
}

const useNarrow = () => useSyncExternalStore(watchNarrow, () => !!window.matchMedia?.(NARROW).matches);

/** Page tree + current page; reads the shared settings staging store. */
function SettingsLayout({ treeRef }: { treeRef: RefObject<SettingsTreeHandle | null> }) {
  const { staged, stagedSecrets, stagedExternal, saving, pagesLoading } = useSettingsDialog();
  const { tree, query, pageId } = usePageTree();
  const filtered = useMemo(() => filterPageTree(tree, query, pageLabels), [tree, query]);
  const all = useMemo(() => flatten(tree), [tree]);
  const narrow = useNarrow();

  const current = all.find((n) => n.key === pageId) ?? all.find((n) => n.page);
  const crumbs = current ? breadcrumb(tree, current.key) : [];
  const dirtyPages = useMemo(() => {
    const pages = new Set(Object.values(staged).map((c) => c.page));
    if (Object.keys(stagedSecrets).length) pages.add(SSH_SETTINGS_PAGE);
    for (const c of Object.values(stagedExternal)) pages.add(c.page);
    return pages;
  }, [staged, stagedSecrets, stagedExternal]);
  const pageDirty = !!current && dirtyPages.has(current.key);

  // Back / forward through pages visited while the dialog is open.
  const [nav, setNav] = useState<{ stack: string[]; index: number }>({ stack: [], index: -1 });
  const currentKey = current?.key;
  if (currentKey && nav.stack[nav.index] !== currentKey) {
    const stack = [...nav.stack.slice(0, nav.index + 1), currentKey];
    setNav({ stack, index: stack.length - 1 });
  }
  const go = (index: number) => {
    setNav((n) => ({ ...n, index }));
    selectPage(nav.stack[index]!);
  };
  const history = {
    back: nav.index > 0 ? () => go(nav.index - 1) : undefined,
    forward: nav.index < nav.stack.length - 1 ? () => go(nav.index + 1) : undefined,
  };

  if (pagesLoading) {
    return (
      <div className={styles.layout}>
        <div className={styles.loading}>
          <Spinner size={16} /> <T>Loading…</T>
        </div>
      </div>
    );
  }

  // One tree at every width, so that crossing it keeps the open page and what it has not saved.
  return (
    <SplitGroup
      id="settings"
      orientation={narrow ? "vertical" : "horizontal"}
      // Stacked, the split is not the user's to drag, and so is never stored.
      disabled={narrow}
      storageKey="omniterm.settings.layout"
      className={clsx(styles.layout, narrow && styles.stacked)}
    >
      <SplitPanel
        id="navigation"
        defaultSize={narrow ? "32%" : "270px"}
        minSize={narrow ? "25%" : "160px"}
        maxSize="40%"
        className={styles.sidebar}
      >
        <div className={styles.tree}>
          <SettingsTree
            handleRef={treeRef}
            roots={filtered}
            counts={tree}
            selected={current?.key}
            ancestors={current ? ancestorKeys(tree, current.key) : []}
            searching={!!query.trim()}
            dirty={dirtyPages}
            onSelect={selectPage}
          />
        </div>
      </SplitPanel>
      {!narrow && <SplitHandle aria-label={tx("Settings pages")} />}
      <SplitPanel id="content" minSize="60%" className={styles.main}>
        <PageHost
          node={current}
          page={current?.page}
          crumbs={crumbs}
          dirty={pageDirty && !saving}
          onReset={() => current && resetPage(current.key)}
          history={history}
          key={current?.key ?? groupKey("")}
        />
      </SplitPanel>
    </SplitGroup>
  );
}

/** OK / Cancel / Apply, ordered per platform by the dialog primitive. */
function useSettingsButtons(): DialogButton[] {
  const { staged, stagedSecrets, stagedExternal, base, globalBase, saving } = useSettingsDialog();
  const pending = useMemo(() => pendingChanges({ base, globalBase, staged }).length > 0, [base, globalBase, staged]);
  const ok = async () => {
    if (await applySettings()) closeSettings();
  };
  return [
    { label: "OK", role: "default", disabled: saving, onClick: () => void ok() },
    { label: "Cancel", role: "cancel", onClick: closeSettings },
    {
      label: "Apply",
      disabled: (!pending && !Object.keys(stagedSecrets).length && !Object.keys(stagedExternal).length) || saving,
      onClick: () => void applySettings(),
    },
  ];
}

function SettingsStatus() {
  const error = useSettingsDialog((s) => s.error);
  return (
    <span className={styles.footerStatus} role="status">
      {error && (
        <span className={styles.error}>
          <Icon name="error" size={14} /> {tx`Could not save: ${error}`}
        </span>
      )}
    </span>
  );
}

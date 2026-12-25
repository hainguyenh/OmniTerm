import { ContributedToolbar } from "@/workbench/ContributedToolbar";
import { useFilePresentationIcons } from "@/platform/filePresentation";
/**
 * The editor area: split layout of panes, each with IDEA-style tabs (preview
 * tab in italics, pinned tabs, modified dot, file icons coloured by file
 * decorations, middle-click close, Alt+click close others, double-click to
 * keep a preview / maximize the editor, context menu) and the active editor.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type FocusEvent, type ReactNode } from "react";
import clsx from "clsx";
import { useShallow } from "zustand/react/shallow";
import { executeAction, useActions } from "@/platform/actions";
import { setContext } from "@/platform/context";
import { useEditorPrefs } from "@/platform/editorSettings";
import { basename, dirname } from "@/platform/project";
import {
  EDITOR_TAB_MIME,
  acceptsEditorDrop,
  dropOnEditor,
  getFileDecoration,
  prepareMenuGroups,
  textEditorWrapperFor,
  EditorShownProvider,
  EditorHeaderSlotProvider,
  useContributions,
  useFileDecorations,
  useEditorDocumentRevision,
  useEditorTabTitles,
  useTextEditorWrappers,
  useMenuSlotItems,
  useWorkbenchSlots,
  type EditorInput,
  type EditorKindContribution,
} from "@/workbench/contributions";
import { useDistractionFree } from "@/workbench/distractionFree";
import { EmptyEditor } from "@/workbench/EditorArea";
import {
  Button,
  EmptyState,
  Icon,
  IconButton,
  Menu,
  SplitGroup,
  SplitHandle,
  SplitPanel,
  Tabs,
  showContextMenu,
  registerDropTarget,
  FILES_DRAG,
  type TabItem,
  type TabsDnd,
} from "@/ui";
import {
  editorController,
  isTextInput,
  tabIcon,
  tabTitle,
  tabTrailing,
  useTabs,
  type VirtualInputData,
} from "../controller";
import { useDocMeta } from "../model/document";
import { activatePane, usePaneActivation } from "./paneActivation";
import { FloatingEditorActions, SplitRightButton } from "./EditorActions";
import { FloatingZoomControls } from "./EditorZoom";
import { inputDirty } from "../model/customDocuments";
import type { LayoutNode, SplitEdge, Tab } from "../model/tabs";
import { dropZoneAt } from "@/ui/pointerDrag";
import { usePhoneBrowser } from "../../../../web/useLayoutSize";
import { isWeb } from "../../../../web/webMode";
import { IdleCat } from "@/ui/IdleCat";
import { disambiguateTitles } from "../model/tabTitles";
import { TextEditorHost } from "./TextEditorHost";
import { FindBar } from "./FindBar";
import { EditorBanners, VirtualBanner } from "./Banner";
import { CodeBreadcrumbs } from "./StatusItems";
import styles from "./EditorArea.module.css";
import { tx } from "@/platform/i18n";

/** The documents of a project-files drag: folders (trailing `/`) are not opened as editors. */
function droppedFiles(payload: string): string[] {
  return payload.split("\n").filter((p) => !!p && !p.endsWith("/"));
}

export function EditorAreaView() {
  const layout = useTabs((s) => s.layout);
  const empty = useTabs((s) => Object.values(s.panes).every((p) => p.tabs.length === 0));
  if (empty && layout.kind === "pane") return <EmptyEditorArea />;
  return (
    <div className={styles.area}>
      <LayoutView node={layout} />
    </div>
  );
}

/** The empty editor still accepts drops: reopening tabs, opening files, feature drags (agent tasks). */
function EmptyEditorArea() {
  const ref = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return registerDropTarget(el, {
      accepts: (type) => type === EDITOR_TAB_MIME || type === FILES_DRAG || acceptsEditorDrop(type),
      over: (data) => setOver(data.type !== FILES_DRAG || droppedFiles(data.payload).length > 0),
      leave: () => setOver(false),
      drop: (data) => {
        setOver(false);
        const paneId = Object.keys(useTabs.getState().panes)[0];
        if (!paneId) return;
        if (data.type === FILES_DRAG) {
          void editorController().openFilesIn(droppedFiles(data.payload), paneId, "center");
          return;
        }
        if (data.type !== EDITOR_TAB_MIME) {
          dropOnEditor(data);
          return;
        }
        const p = parseTabPayload(data.payload);
        if (p) editorController().moveTab(p.paneId, p.tabId, paneId, 0);
      },
    });
  }, []);
  return (
    <div ref={ref} className={clsx(styles.area, styles.emptyArea)} data-empty-editor="">
      <EmptyEditor />
      {over && <div className={clsx(styles.dropZone, styles["drop-center"])} aria-hidden="true" />}
    </div>
  );
}

function LayoutView({ node }: { node: LayoutNode }): ReactNode {
  if (node.kind === "pane") return <PaneView paneId={node.paneId} />;
  return (
    <SplitGroup orientation={node.dir === "row" ? "horizontal" : "vertical"} className={styles.group} id={node.id}>
      {node.children.map((child, i) => (
        <Fragment key={child.kind === "pane" ? child.paneId : child.id}>
          {i > 0 && <SplitHandle className={styles.paneGap} hairline={false} />}
          <SplitPanel id={child.kind === "pane" ? child.paneId : child.id} minSize={120}>
            <LayoutView node={child} />
          </SplitPanel>
        </Fragment>
      ))}
    </SplitGroup>
  );
}

type DropZone = SplitEdge | "center";

function parseTabPayload(raw: string): { paneId: string; tabId: string } | null {
  try {
    const v = JSON.parse(raw) as { paneId?: unknown; tabId?: unknown };
    return typeof v.paneId === "string" && typeof v.tabId === "string" ? { paneId: v.paneId, tabId: v.tabId } : null;
  } catch {
    return null;
  }
}

/** Directory hints for open files sharing a name, across all panes. */
function useTitleHints(): Map<string, string> {
  const paths = useTabs(
    useShallow((s) => {
      const out: string[] = [];
      for (const p of Object.values(s.panes))
        for (const t of p.tabs) if (t.input.kind === "file" && t.input.path) out.push(t.input.path);
      return out.sort();
    }),
  );
  return useMemo(() => disambiguateTitles(paths), [paths]);
}

const virtualData = (input: EditorInput) => input.data as VirtualInputData | undefined;

function PaneView({ paneId }: { paneId: string }) {
  const ctrl = editorController();
  const pane = useTabs((s) => s.panes[paneId]);
  const isActivePane = useTabs((s) => s.activePane === paneId);
  const multiPane = useTabs((s) => s.layout.kind === "split");
  const kinds = useContributions((s) => s.editorKinds);
  const titleRevision = useEditorTabTitles((s) => s.revision);
  const tabs = useMemo(() => pane?.tabs ?? [], [pane]);
  const paths = tabs.map((t) => t.input.path ?? "");
  const textDirty = useDocMeta(useShallow((s) => paths.map((p) => !!s[p]?.dirty)));
  useEditorDocumentRevision();
  const dirty = tabs.map((tab, i) => inputDirty(tab.input, kinds) ?? textDirty[i] ?? false);
  const colors = useFileDecorations(useShallow(() => paths.map((p) => (p ? (getFileDecoration(p)?.color ?? "") : ""))));
  const tints = useFileDecorations(useShallow(() => paths.map((p) => (p ? (getFileDecoration(p)?.tint ?? "") : ""))));

  const hints = useTitleHints();
  const [section, setSection] = useState<HTMLElement | null>(null);
  usePaneActivation(section, paneId);
  const [dropZone, setDropZone] = useState<DropZone | null>(null);
  const tabPrefs = useEditorPrefs().tabs;
  const distractionFree = useDistractionFree((s) => s.active);
  // A phone browser shows one pane, so it has no Split Right at all.
  const phone = usePhoneBrowser();
  const { showExtension, markModified, showCloseButton, showFileIcon, showDirectoryForNonUnique, showFullPathOnHover } =
    tabPrefs;

  const fileIcons = useFilePresentationIcons(
    showFileIcon ? tabs.flatMap((t) => (t.input.kind === "file" && t.input.path ? [t.input.path] : [])) : [],
  );
  const items: TabItem[] = useMemo(() => {
    // A kind's title may change without the tab state (a renamed agent task).
    void titleRevision;
    const names = tabs.map((t) => tabTitle(t.input, kinds));
    return tabs.map((t, i) => {
      const full = names[i]!;
      const dot = full.lastIndexOf(".");
      const name = t.input.kind === "file" && !showExtension && dot > 0 ? full.slice(0, dot) : full;
      const dupe = !showDirectoryForNonUnique
        ? null
        : t.input.kind === "file" && t.input.path
          ? (hints.get(t.input.path) ?? null)
          : names.filter((n) => n === name).length > 1 && t.input.path
            ? basename(dirname(t.input.path))
            : null;
      const kindMark = tabTrailing(t.input, kinds);
      const pin = t.pinned ? <Icon name="pin" size={11} className={styles.pin} label="Pinned" /> : null;
      return {
        id: t.id,
        label: (
          <>
            {markModified && dirty[i] ? `*${name}` : name}
            {dupe && <span className={styles.dupe}>{dupe}</span>}
          </>
        ),
        text: dupe ? `${name} — ${dupe}` : name,
        icon: showFileIcon
          ? t.input.kind === "file" && t.input.path
            ? fileIcons.get(t.input.path)
            : tabIcon(t.input, kinds)
          : undefined,
        italic: t.preview,
        modified: dirty[i],
        closable: showCloseButton,
        color: colors[i] || undefined,
        tint: tints[i] || undefined,
        tooltip: virtualTooltip(t.input) ?? (showFullPathOnHover ? (t.input.path ?? name) : undefined),
        trailing:
          kindMark || pin ? (
            <>
              {kindMark}
              {pin}
            </>
          ) : undefined,
      };
    });
  }, [
    fileIcons,
    tabs,
    kinds,
    titleRevision,
    dirty,
    colors,
    tints,
    hints,
    showExtension,
    markModified,
    showCloseButton,
    showFileIcon,
    showDirectoryForNonUnique,
    showFullPathOnHover,
  ]);

  const pinnedCount = tabs.filter((t) => t.pinned).length;
  // Settings › Editor Tabs › Tab placement Left / Right: a vertical, scrolling column.
  const vertical = tabPrefs.placement === "left" || tabPrefs.placement === "right";
  const pinnedRow = tabPrefs.pinnedSeparateRow && pinnedCount > 0 && pinnedCount < tabs.length;
  const dnd = useMemo(() => {
    // A tab released outside the window detaches into a forced new window.
    const dropOutside = (raw: string) => {
      const p = parseTabPayload(raw);
      if (p) void ctrl.detachTab(p.paneId, p.tabId);
    };
    const strip = (offset: number, pin?: boolean): TabsDnd => ({
      type: EDITOR_TAB_MIME,
      payload: (tabId) => JSON.stringify({ paneId, tabId }),
      onDrop: (raw, index) => {
        const p = parseTabPayload(raw);
        if (p) ctrl.moveTab(p.paneId, p.tabId, paneId, index + offset, pin);
      },
      onDropOutside: dropOutside,
    });
    return { all: strip(0), pinned: strip(0, true), rest: strip(pinnedCount, false) };
  }, [ctrl, paneId, pinnedCount]);

  // Dropping a tab or project files on the editor: an edge splits, the middle opens / moves here.
  const contentRef = useRef<HTMLDivElement>(null);
  const [actionSlot, setActionSlot] = useState<HTMLElement | null>(null);
  const hasPane = !!pane;
  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;
    const zoneAt = (x: number, y: number) => dropZoneAt(x, y, el.getBoundingClientRect());
    return registerDropTarget(el, {
      accepts: (type) => type === EDITOR_TAB_MIME || type === FILES_DRAG || acceptsEditorDrop(type),
      over: (data, x, y) => {
        if (data.type === FILES_DRAG) setDropZone(droppedFiles(data.payload).length ? zoneAt(x, y) : null);
        else setDropZone(data.type === EDITOR_TAB_MIME ? zoneAt(x, y) : "center");
      },
      leave: () => setDropZone(null),
      drop: (data, x, y) => {
        const zone = zoneAt(x, y);
        setDropZone(null);
        if (data.type === FILES_DRAG) {
          void ctrl.openFilesIn(droppedFiles(data.payload), paneId, zone);
          return;
        }
        if (data.type !== EDITOR_TAB_MIME) {
          // A drop from a tool window lands in the pane it was dropped on.
          useTabs.setState((s) => ({ ...s, activePane: s.panes[paneId] ? paneId : s.activePane }), true);
          dropOnEditor(data);
          return;
        }
        const p = parseTabPayload(data.payload);
        if (!p) return;
        const target = useTabs.getState().panes[paneId];
        if (zone === "center") ctrl.moveTab(p.paneId, p.tabId, paneId, target?.tabs.length ?? 0);
        else ctrl.moveTabToSplit(p.paneId, p.tabId, paneId, zone);
      },
    });
  }, [ctrl, paneId, hasPane]);

  if (!pane) return null;
  const active = pane.tabs.find((t) => t.id === pane.active) ?? null;
  const kept = keptTabs(pane.tabs, pane.mru, kinds);

  const onFocus = () => {
    setContext("editorFocus", true);
    if (!isActivePane) useTabs.setState((s) => ({ ...s, activePane: paneId }), true);
    ctrl.publishContext();
  };
  const onBlur = (e: FocusEvent) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setContext("editorFocus", false);
  };

  const hidden = tabPrefs.placement === "none" || distractionFree;
  const strip = (stripItems: TabItem[], stripDnd: TabsDnd, trailing: ReactNode) => (
    <Tabs
      className={clsx(styles.tabs, !pinnedRow && hidden && styles.tabsHidden)}
      variant="editor"
      orientation={vertical ? "vertical" : "horizontal"}
      aria-label="Editor tabs"
      items={stripItems}
      activeId={pane.active}
      panelIdPrefix={`editor-${paneId}`}
      dnd={stripDnd}
      layout={tabPrefs.multipleRows ? "wrap" : tabPrefs.oneRowOverflow === "squeeze" ? "squeeze" : "scroll"}
      closePosition={tabPrefs.closeButtonPosition === "left" ? "left" : "right"}
      onSelect={(id) => ctrl.activate(paneId, id)}
      onClose={(id) => void ctrl.closeTab(paneId, id)}
      onCloseOthers={(id) => void ctrl.closeOthers(paneId, id)}
      closeOnShiftClick
      onDoubleClick={(id) => {
        // IDEA: a preview tab becomes a regular one; any other tab maximizes the editor.
        if (pane.tabs.find((t) => t.id === id)?.preview) ctrl.keepTab(paneId, id);
        else void executeAction("toolwindow.hideAll");
      }}
      onContextMenu={(id, e) => {
        const tab = pane.tabs.find((t) => t.id === id);
        if (!tab) return;
        e.preventDefault();
        // Contributed groups (Run '…') may read a background tab's file first (bounded wait).
        const at = { x: e.clientX, y: e.clientY };
        const path = tab.input.kind === "file" ? tab.input.path : undefined;
        if (!path) return showContextMenu(at, ctrl.tabMenu(paneId, tab));
        void prepareMenuGroups("editorTab", { paths: [path] }).then(() =>
          showContextMenu(at, ctrl.tabMenu(paneId, tab)),
        );
      }}
      trailing={trailing}
    />
  );
  // OmniTerm: the tab row ends with what acts on tabs and the pane (Tab Actions ⋮, the pane's own
  // buttons); the editor's actions float at its top-right corner (`FloatingEditorActions`). A
  // browser ends the row with Split Right too, unless the row is hidden.
  const splitInStrip = isWeb() && !phone && !hidden;
  const trailing = <PaneStripActions paneId={paneId} tab={active && !hidden ? active : null} split={splitInStrip} />;

  return (
    <section
      className={clsx(
        styles.pane,
        multiPane && !isActivePane && styles.inactivePane,
        isActivePane && styles.activePane,
        tabPrefs.placement === "bottom" && styles.tabsBottom,
        vertical && styles.tabsVertical,
        tabPrefs.placement === "right" && styles.tabsRight,
      )}
      ref={setSection}
      data-pane-id={paneId}
      aria-label={tx("Editor")}
      onFocus={onFocus}
      onBlur={onBlur}
    >
      {pinnedRow ? (
        // Settings › Editor Tabs › Show pinned tabs in a separate row.
        <div className={clsx(styles.tabRows, hidden && styles.tabsHidden)}>
          {strip(items.slice(0, pinnedCount), dnd.pinned, undefined)}
          {strip(items.slice(pinnedCount), dnd.rest, trailing)}
        </div>
      ) : (
        strip(items, dnd.all, trailing)
      )}
      <div
        className={styles.content}
        role="tabpanel"
        id={active ? `editor-${paneId}-panel-${active.id}` : undefined}
        aria-labelledby={active ? `editor-${paneId}-tab-${active.id}` : undefined}
        ref={contentRef}
      >
        <EditorHeaderSlotProvider value={actionSlot}>
          {kept.map((tab) => (
            <KindEditor key={tab.id} tab={tab} shown={tab === active} kept />
          ))}
          {!active ? (
            multiPane ? (
              <EmptyPane paneId={paneId} />
            ) : (
              <EmptyEditor />
            )
          ) : (
            !kept.includes(active) && <PaneContent paneId={paneId} tab={active} />
          )}
        </EditorHeaderSlotProvider>
        {active && (
          <FloatingEditorActions
            paneId={paneId}
            tab={active}
            split={!phone && !splitInStrip}
            contentRef={contentRef}
            actionSlotRef={setActionSlot}
          />
        )}
        {active && <FloatingZoomControls contentRef={contentRef} tabId={active.id} />}
        {dropZone && <div className={clsx(styles.dropZone, styles[`drop-${dropZone}`])} aria-hidden="true" />}
      </div>
    </section>
  );
}

/** Tab tooltip of a library class: where it comes from, then its URI. */
function virtualTooltip(input: EditorInput): string | null {
  if (input.kind !== "virtual") return null;
  const d = virtualData(input);
  return [d?.description, input.path].filter(Boolean).join("\n");
}

function PaneContent({ paneId, tab }: { paneId: string; tab: Tab }) {
  const crumbs = !useDistractionFree((s) => s.active);
  const wrappers = useTextEditorWrappers((s) => s.wrappers);
  if (isTextInput(tab.input)) {
    const virtual = tab.input.kind === "virtual" ? virtualData(tab.input) : undefined;
    const wrapper = tab.input.kind === "file" ? textEditorWrapperFor(wrappers, tab.input.path) : undefined;
    const host = <TextEditorHost key={tab.id} tabId={tab.id} />;
    return (
      <>
        {virtual ? (
          <VirtualBanner path={tab.input.path!} decompiled={virtual.decompiled} description={virtual.description} />
        ) : (
          <EditorBanners path={tab.input.path} />
        )}
        <FindBar paneId={paneId} />
        {crumbs && <CodeBreadcrumbs path={tab.input.path!} tabId={tab.id} position="top" />}
        {wrapper ? (
          <wrapper.component
            key={tab.id}
            path={tab.input.path}
            tabId={tab.id}
            // The floating editor actions host the layout controls, tabs shown or not.
            actionsInTabs={!!wrapper.tabActions}
          >
            {host}
          </wrapper.component>
        ) : (
          host
        )}
        {crumbs && <CodeBreadcrumbs path={tab.input.path!} tabId={tab.id} position="bottom" />}
      </>
    );
  }
  return <KindEditor key={tab.id} tab={tab} shown />;
}

/** Tabs of a pane kept mounted while hidden: the most recently used ones of `keepAlive` kinds. */
const KEPT_TABS = 5;

function keptTabs(tabs: Tab[], mru: string[], kinds: Map<string, EditorKindContribution>): Tab[] {
  const recent = mru
    .map((id) => tabs.find((t) => t.id === id))
    .filter((t): t is Tab => !!t && !!kinds.get(t.input.kind)?.keepAlive)
    .slice(0, KEPT_TABS);
  // In tab order, so switching tabs doesn't move their DOM (which would lose scroll offsets).
  return tabs.filter((t) => recent.includes(t));
}

/**
 * `shown`: the pane's visible tab, which focusing the editor area reaches. A hidden `kept` tab
 * keeps its layout (content-visibility), so showing it again needn't lay it out from scratch;
 * its content can't be focused or hit while skipped.
 */
function KindEditor({ tab, shown, kept = false }: { tab: Tab; shown: boolean; kept?: boolean }) {
  const kinds = useContributions((s) => s.editorKinds);
  const kind = kinds.get(tab.input.kind);
  if (!kind) return <EmptyState icon="file" title={tx`No editor for “${tab.input.kind}”`} />;
  const Component = kind.component;
  return (
    <div
      className={clsx(styles.kind, kept && styles.kept, !shown && styles.keptHidden)}
      data-editor-focus={shown ? "" : undefined}
      tabIndex={-1}
      aria-hidden={shown ? undefined : true}
    >
      <EditorShownProvider value={shown}>
        <Component input={tab.input} />
      </EditorShownProvider>
    </div>
  );
}

/**
 * OmniTerm: the pane's own buttons at the right end of its tab strip (contributed to the
 * `editor.pane` slot: maximize the pane, new session in it). Pressing one makes its pane the
 * active one first, so the action runs for this pane.
 */
function PaneStripActions({ paneId, tab, split }: { paneId: string; tab: Tab | null; split: boolean }) {
  return (
    <div
      className={styles.paneStrip}
      onPointerDownCapture={() => {
        activatePane(paneId);
      }}
    >
      {tab && <TabActionsMenu paneId={paneId} tab={tab} />}
      <ContributedToolbar slot="editor.pane" />
      {tab && split && <SplitRightButton paneId={paneId} tab={tab} className={styles.stripSplit} />}
    </div>
  );
}

/**
 * OmniTerm: a pane of a split layout without tabs. The `emptyPane` workbench slot (a launcher that
 * receives the pane) and the `editor.emptyPane` menu slot (buttons) offer what to start in it.
 */
function EmptyPane({ paneId }: { paneId: string }) {
  const actions = useActions((s) => s.actions);
  const items = useMenuSlotItems((s) => s.slots["editor.emptyPane"]) ?? [];
  const Launcher = useWorkbenchSlots((s) => s.emptyPane);
  return (
    <div
      className={styles.emptyPane}
      onPointerDownCapture={() => {
        // Its buttons start something in this pane, so it must be the active one first.
        activatePane(paneId);
      }}
    >
      {Launcher ? (
        <div className={styles.emptyPaneLauncher}>
          <IdleCat perched />
          <Launcher paneId={paneId} />
        </div>
      ) : (
        <>
          <IdleCat />
          <div>{tx("Empty pane")}</div>
        </>
      )}
      <div className={styles.emptyPaneActions}>
        {items
          .filter((item) => actions.has(item.action))
          .map((item) => (
            <Button key={item.action} onClick={() => void executeAction(item.action, item.arg)}>
              {item.verbatim ? item.label : tx(item.label)}
            </Button>
          ))}
      </div>
      <div className={styles.emptyPaneHint}>{tx("Drop a tab here to move it into this pane")}</div>
    </div>
  );
}

/** The active tab's menu (IDEA: tab actions ⋮) at the right end of the tab row. */
function TabActionsMenu({ paneId, tab }: { paneId: string; tab: Tab }) {
  const ctrl = editorController();
  const [open, setOpen] = useState(false);
  const moreRef = useRef<HTMLButtonElement>(null);
  return (
    <>
      <IconButton
        ref={moreRef}
        icon="more"
        title="Tab Actions"
        size="small"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      />
      <Menu
        open={open}
        onClose={() => setOpen(false)}
        anchor={moreRef}
        placement="bottom-end"
        aria-label="Tab actions"
        items={ctrl.tabMenu(paneId, tab)}
      />
    </>
  );
}

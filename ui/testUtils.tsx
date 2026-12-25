import { fireEvent, screen } from "@testing-library/react";
import { TOKYO_NIGHT } from "./themes";
import { staticShellOptions } from "./shellOptions";
import type { Connection } from "./domain";

type Api = Window["omnitermAPI"];

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function deepMerge<T extends Record<string, unknown>>(base: T, patch: Partial<T>): T {
  const out: Record<string, unknown> = { ...base };
  for (const key of Object.keys(patch)) {
    const val = patch[key];
    if (isObject(val) && isObject(out[key])) {
      out[key] = deepMerge(out[key] as Record<string, unknown>, val as Record<string, unknown>);
    } else if (val !== undefined) {
      out[key] = val;
    }
  }
  return out as T;
}

const defaultSettings: AppSettings = {
  themeId: TOKYO_NIGHT.id,
  fontSize: 14,
  smartColors: true,
  checkUpdatesOnStartup: true,
  darkMode: true,
  shortcuts: {
    zoomIn: "Ctrl+=",
    zoomOut: "Ctrl+-",
    zoomReset: "Ctrl+0",
    newSession: "Ctrl+N",
    newFolder: "Ctrl+Shift+N",
    openSettings: "Ctrl+,",
    toggleThemeMode: "Ctrl+/",
    layout1: "Ctrl+1",
    layout2: "Ctrl+2",
    layout3: "Ctrl+3",
    layout4: "Ctrl+4",
    layout5: "Ctrl+5",
    layout6: "Ctrl+6",
    layout7: "Ctrl+7",
    layout8: "Ctrl+8",
    toggleSidebar: "Ctrl+B",
    commandPalette: "CommandOrControl+P",
    closeTab: "Ctrl+W",
    toggleAppFullscreen: "F11",
    agentQuota: "Ctrl+Alt+Q",
    pasteScript: "Ctrl+Alt+V",
    newTempNote: "Ctrl+Shift+T"
  },
};

const defaultUpdateState: UpdateState = {
  current: "0.0.0",
  latest: null,
  latestTag: null,
  latestName: "",
  notes: "",
  htmlUrl: "",
  publishedAt: null,
  updateAvailable: false,
  skippedVersion: null,
  lastCheckAt: null,
  error: null,
  checking: false,
  isPortable: false,
  portableAssetUrl: null,
  installerAssetUrl: null,
  downloadProgress: null,
  downloadStatus: null,
  hasNewerVersion: false,
};

const noopSub = () => () => {};

const defaults: Api = {
  connections: {
    load: async () => ({ folders: [], connections: [] }),
    save: async () => {},
    localSshSessions: async () => [],
  },
  customArt: {
    upload: async () => '',
    get: async () => null,
    remove: async () => {},
  },
  plugin: {
    list: async () => [],
    builtinIds: async () => [],
    onChanged: () => () => {},
    setEnabled: async () => {
      throw new Error('Unknown plugin')
    },
  },
  // Absent plugin by default: `info` answers false, so no quota UI mounts in unrelated tests.
  agentQuota: {
    info: async () => false,
    detect: async () => [],
    suspend: async () => ({ frozen: [], newlyFrozen: 0, errors: [] }),
    resume: async () => 0,
    resumeAll: async () => 0,
    terminate: async () => 0,
    fetchUsage: async () => ({ windows: [], fetchedAt: 0 }),
    wake: async () => ({ ok: true }),
  },
  alwaysAwake: {
    info: async () => true,
    getState: async () => ({
      enabled: false,
      alwaysAwake: false,
      allowScreenSleep: true,
      mode: 'activeOnly',
      expiresAtMs: 0,
      activeSessionCount: 0,
      keepingAwake: false,
      supported: true,
      error: null,
    }),
    setState: async (payload: AlwaysAwakeConfig) => ({
      ...payload,
      activeSessionCount: 0,
      keepingAwake: false,
      supported: true,
      error: null,
    }),
    onState: noopSub,
  },
  workspace: {
    list: async () => [],
    create: async (name: string) => ({ id: 'ws#new', name, folders: [], order: 0, pins: [] }),
    add: async () => null,
    addFolder: async () => null,
    removeFolder: async () => ({ id: 'ws#removed-folder', name: 'workspace', folders: [], order: 0, pins: [] }),
    renameFolder: async () => ({ id: 'ws#renamed-folder', name: 'workspace', folders: [], order: 0, pins: [] }),
    exportFile: async () => null,
    setFolderDisabled: async () => ({ id: 'ws#toggled-folder', name: 'workspace', folders: [], order: 0, pins: [] }),
    importFile: async () => null,
    remove: async () => {},
    rename: async (id: string, name: string) => ({ id, name, folders: [], order: 0, pins: [] }),
    setAppearance: async (id: string, color?: import('./domain').Workspace['color'], icon?: import('./domain').Workspace['icon']) => ({
      id, name: 'workspace', folders: [], order: 0, pins: [], color, icon,
    }),
    setFolderColor: async (id: string, folderId: string, color?: import('./domain').WorkspaceFolder['color']) => ({
      id, name: 'workspace', folders: [{ id: folderId, name: 'folder', path: 'C:/workspace', color }], order: 0, pins: [],
    }),
    move: async () => [],
    setPinned: async (workspaceId: string, folderId: string, path: string, pinned: boolean) => ({
      id: workspaceId,
      name: 'workspace',
      folders: [{ id: folderId, name: 'folder', path: 'C:/workspace' }],
      order: 0,
      pins: pinned ? [{ folderId, path }] : [],
    }),
    scanScripts: async () => [],
    scanFolders: async () => [],
    scanFolderEntries: async () => ({ entries: [], total: 0, hasMore: false }),
    run: async () => true,
    readScript: async () => '',
    writeScript: async () => {},
    createDirectory: async (_wsId: string, path: string) => path,
    moveFile: async (_wsId: string, _from: string, to: string) => to,
    deleteFile: async () => {},
    loadConnections: async () => [],
    saveConnection: async (_workspaceId: string, connection: Connection) => connection,
    deleteConnection: async () => true,
  },
  connect: {
    rdp: async () => ({ ok: true }),
    rdpDisconnect: () => {},
    rdpSetBounds: () => {},
    rdpSetVisible: () => {},
    rdpSetOverlay: () => {},
    rdpSetDetached: () => {},
    rdpResetTrust: async () => {},
    onRDPDetachState: noopSub,
    overlayInit: async () => null,
    onRDPLatency: noopSub,
    onRDPReady: noopSub,
    onRDPDocked: noopSub,
    onRDPError: noopSub,
    onRDPClosed: noopSub,
    ssh: () => {},
    sshDisconnect: () => {},
    sshInput: () => {},
    sshResize: () => {},
    onSSHReady: noopSub,
    onSSHData: noopSub,
    onSSHError: noopSub,
    onSSHClosed: noopSub,
    onSessionMetrics: noopSub,
    local: () => {},
    localDisconnect: () => {},
    interruptSession: async () => {},
    localInput: () => {},
    localResize: () => {},
    onLocalReady: noopSub,
    onLocalData: noopSub,
    onLocalError: noopSub,
    ackOutput: () => {},
    onLocalClosed: noopSub,
    onLocalActivity: noopSub,
  },
  terminalWindow: {
    detachedSessionId: null,
    detach: async () => false,
    bootstrap: async () => null,
    resume: async () => null,
    reattach: async () => false,
    focus: () => {},
    release: () => {},
    onReattached: noopSub,
    onClosed: noopSub,
    reportContext: async () => {},
    onContext: noopSub,
  },
  clipboard: {
    writeText: async () => {},
    readText: async () => "",
    readImage: async () => null,
    saveImageTemp: async () => "C:/temp/omniterm-paste-mock.png",
  },
  attachments: {
    save: async () => null,
    importClipboardFiles: async () => [],
    list: async () => ({ dir: "C:/data/attachments", files: [] }),
    clear: async () => ({ removed: 0, bytes: 0, failed: 0 }),
    move: async () => [],
  },
  sftp: {
    home: async () => "/home",
    list: async () => [],
    realpath: async () => "/",
    mkdir: async () => {},
    rename: async () => {},
    delete: async () => {},
    rmdirRecursive: async () => {},
    download: async () => false,
    upload: async () => 0,
    onProgress: noopSub,
  },
  app: {
    platform: "win32",
    revealLog: async () => "",
    clearLog: async () => false,
    openInSystem: async () => {},
    setZoomFactor: () => {},
    getZoomFactor: () => 1,
  },
  files: {
    exportJson: async () => false,
    exportText: async () => false,
    importJson: async () => null,
    importFile: async () => null,
    getHomeDir: async () => "",
    pickDirectory: async () => null,
  },
  settings: {
    get: async () => defaultSettings,
    save: async () => {},
    exportAll: async () => ({ version: 1, exportedAt: new Date().toISOString(), sections: {} }),
    importAll: async () => ({ imported: {} }),
    onChanged: noopSub,
    systemExcludedViewExts: async () => [],
  },
  updates: {
    check: async () => defaultUpdateState,
    state: async () => defaultUpdateState,
    skip: async () => defaultUpdateState,
    getVersion: async () => "0.0.0",
    showSaveDialog: async () => null,
    downloadPortable: async () => {},
    downloadInstaller: async () => {},
    nativeCheck: async () => ({ available: false, reason: 'updater-disabled' }),
    nativeInstall: async () => {},
    onState: noopSub,
  },
  themes: {
    list: async () => [TOKYO_NIGHT],
    openFolder: async () => {},
    save: async () => {},
    delete: async () => {},
  },
  windowControl: {
    minimize: async () => {},
    toggleMaximize: async () => {},
    close: async () => {},
    isMaximized: async () => false,
    setFullscreen: async () => {},
    onMaximizedState: noopSub,
  },
  shells: {
    ready: () => {},
    release: () => {},
    // Tauri-only: registers an unsaved shell and returns the record to open a pane with.
    open: (shell?: string, _workspaceId?: string | null, _folderId?: string | null) =>
      Promise.resolve({ id: 'adhoc-test', name: 'PowerShell', type: 'LOCAL', shell: shell ?? 'default' }),
    // Tauri-only probe of the shells this machine can start. Read at call time so a test that
    // overrides `app.platform` gets that platform's shells, as the real backend would.
    list: async () => staticShellOptions(window.omnitermAPI?.app?.platform ?? 'win32'),
    onOpen: noopSub,
  },
  tempNotes: {
    list: async () => [],
    read: async () => '',
    write: async () => ({ id: 'note', title: '', mtime_ms: 0, size: 0 }),
    delete: async () => true,
    saveAs: async () => null,
  },
};

export function mockOmnitermAPI(overrides: Record<string, unknown> = {}) {
  const api = deepMerge(defaults, overrides as Record<string, unknown>);
  Object.defineProperty(window, "omnitermAPI", {
    value: api,
    configurable: true,
    writable: true,
  });
}

/** Picks `option` in the IDE listbox select named `label`. */
export function chooseOption(label: string, option: string): void {
  // The listbox is virtualised and jsdom has no layout: give elements a size so its rows render.
  for (const size of ["clientHeight", "offsetHeight"] as const) {
    Object.defineProperty(HTMLElement.prototype, size, { configurable: true, get: () => 600 });
  }
  fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(screen.getByRole("option", { name: option }));
}

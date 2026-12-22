/**
 * UpdateSettings — the Settings dialog's "Updates" section.
 *
 * Opt-in update checking: the current state, the download/install actions, skipping a version, and the
 * startup-check toggle. Nothing here contacts a server until the user asks.
 *
 * This used to be `AdvancedSettings`, one half of an "Advanced" tab it shared with the encrypted vault
 * backup. That pairing was wrong: the backup only functions with a connection-manager plugin (it now
 * lives beside that plugin in PluginManager), while checking for updates is ordinary app settings and
 * belongs in plain sight under General. The tab itself is gone.
 *
 * Backend-agnostic on purpose: everything goes through `window.omnitermAPI`, which is the Electron
 * typed commands exposed by src/omnitermAPI.ts.
 */

import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Download, Loader2, RotateCw, X } from 'lucide-react'
import { useProject } from '../ide/platform/project'
import { saveUpdateSource, type UpdateSourceChoice } from '../workbench/updater'
import { Tooltip } from './Tooltip'

export interface UpdateSettingsProps {
  appSettings: AppSettings
  setAppSettings: (s: AppSettings) => void
  updateState: UpdateState | null
  updateChecking: boolean
  installerChoiceOpen: boolean
  setInstallerChoiceOpen: (v: boolean) => void
  checkForUpdates: () => void
  skipThisVersion: () => void
  clearSkippedVersion: () => void
  handleDownloadPortable: () => void
  handleDownloadInstaller: (installNow: boolean) => void
}

export default function UpdateSettings({
  appSettings,
  setAppSettings,
  updateState,
  updateChecking,
  installerChoiceOpen,
  setInstallerChoiceOpen,
  checkForUpdates,
  skipThisVersion,
  clearSkippedVersion,
  handleDownloadPortable,
  handleDownloadInstaller,
}: UpdateSettingsProps) {
  // Native signed-update path: probed once. Unsigned/dev builds answer "updater-disabled" and the
  // manual download flow below stays the only path, exactly as before.
  const [nativeReady, setNativeReady] = useState(false)
  const [nativeInstalling, setNativeInstalling] = useState(false)
  // Same setting as Settings › Updates › Update source (`general.updateSource`).
  const storedSource = useProject((state) => state.settings?.general?.updateSource)
  const updateSource: UpdateSourceChoice = storedSource === 'github' || storedSource === 'cnb' ? storedSource : 'auto'
  const handleSourceChange = (choice: UpdateSourceChoice) => {
    void saveUpdateSource(choice)
  }
  useEffect(() => {
    let alive = true
    window.omnitermAPI?.updates?.nativeCheck?.()
      .then((r) => { if (alive) setNativeReady(r.available === true) })
      .catch(() => { if (alive) setNativeReady(false) })
    return () => { alive = false }
  }, [])
  const runNativeInstall = async () => {
    setNativeInstalling(true)
    try { await window.omnitermAPI.updates.nativeInstall() } finally { setNativeInstalling(false) }
  }
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-xs font-bold text-theme-fg uppercase tracking-wider">Application Updates</h3>
          <p className="text-[11px] text-theme-dim mt-0.5 leading-relaxed">
            Opt-in only — OmniTerm never contacts a server for updates unless you ask it to here, or switch on the startup check below.
          </p>
        </div>
        {updateState?.updateAvailable && (
          <span className="flex items-center gap-1 text-[8px] font-bold uppercase tracking-wider text-theme-success px-2 py-0.5 rounded-full border border-theme-success/30 bg-theme-success/10 flex-shrink-0">
            <span className="block h-1.5 w-1.5 rounded-full bg-theme-success" />
            v{updateState.latest} available
          </span>
        )}
      </div>

      <div className="border-t border-theme-border pt-2">
          {updateState?.updateAvailable ? (
            <div className="rounded-xl bg-theme-accent/8 border border-theme-success/30 px-3 py-2.5 flex flex-col gap-2">
              <div className="flex items-center gap-2">
                <Download className="w-4 h-4 text-theme-success flex-shrink-0" />
                <span className="text-xs font-semibold text-theme-success">
                  Update available — v{updateState.latest}
                </span>
              </div>
              <p className="text-[11px] text-theme-fg leading-relaxed">
                You're on v{updateState.current}. {updateState.isPortable ? 'Download the portable update.' : 'Download the installer.'}
              </p>

              {updateState.downloadStatus && (
                <div className="text-[11px] text-[var(--theme-accent)] font-semibold bg-theme-bg px-2 py-1 rounded border border-theme-border animate-pulse">
                  {updateState.downloadStatus}
                </div>
              )}

              {installerChoiceOpen ? (
                <div className="flex flex-col gap-2 p-2 bg-theme-bg rounded-lg border border-theme-border mt-1.5">
                  <p className="text-[10px] text-theme-fg font-semibold">How would you like to install the update?</p>
                  <div className="flex gap-2">
                    <Tooltip content="Download update and launch installer immediately" placement="bottom">
                      <button
                        type="button"
                        disabled={updateChecking}
                        onClick={() => handleDownloadInstaller(true)}
                        className="flex-1 text-[11px] font-bold py-1.5 px-2 rounded-lg bg-theme-accent text-theme-accent-fg hover:brightness-110 disabled:opacity-60 transition-colors"
                      >
                        Install now
                      </button>
                    </Tooltip>
                    <Tooltip content="Download update in background and install upon exiting" placement="bottom">
                      <button
                        type="button"
                        disabled={updateChecking}
                        onClick={() => handleDownloadInstaller(false)}
                        className="flex-1 text-[11px] font-bold py-1.5 px-2 rounded-lg border border-theme-border text-theme-fg hover:border-theme-accent disabled:opacity-60 transition-colors"
                      >
                        On exit
                      </button>
                    </Tooltip>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2 mt-0.5">
                  {nativeReady ? (
                    /* Signed build: the updater verifies and installs natively, then relaunches. */
                    <Tooltip content="Verify, install and relaunch — no manual download" placement="bottom">
                      <button
                        type="button"
                        disabled={nativeInstalling || updateChecking}
                        onClick={() => void runNativeInstall()}
                        className="relative flex-1 inline-flex items-center justify-center gap-1.5 text-xs font-bold py-2 px-2.5 rounded-lg bg-theme-accent text-theme-accent-fg hover:brightness-110 disabled:opacity-60 transition-colors"
                      >
                        {nativeInstalling ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                        Download & install
                      </button>
                    </Tooltip>
                  ) : (
                    <>
                  <Tooltip content={updateState.isPortable ? 'Download portable zip archive' : 'Install latest update'} placement="bottom">
                    <button
                      type="button"
                      disabled={updateChecking}
                      onClick={updateState.isPortable ? handleDownloadPortable : () => setInstallerChoiceOpen(true)}
                      className="relative flex-1 inline-flex items-center justify-center gap-1.5 text-xs font-bold py-2 px-2.5 rounded-lg bg-theme-accent text-theme-accent-fg hover:brightness-110 disabled:opacity-60 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      {updateState.isPortable ? 'Download update' : 'Install update'}
                      <span className="absolute -top-0.5 -right-0.5 block h-1.5 w-1.5 rounded-full bg-red-500 ring-1 ring-theme-success" />
                    </button>
                  </Tooltip>
                  <Tooltip content={`Ignore notification for version ${updateState.latest}`} placement="bottom">
                    <button
                      type="button"
                      disabled={updateChecking}
                      onClick={skipThisVersion}
                      className="inline-flex items-center justify-center gap-1.5 text-xs font-bold py-2 px-2.5 rounded-lg border border-theme-border text-theme-fg hover:border-theme-accent hover:text-theme-accent disabled:opacity-60 transition-colors"
                    >
                      Skip v{updateState.latest}
                    </button>
                  </Tooltip>
                    </>
                  )}
                </div>
              )}
            </div>
          ) : updateState?.error ? (
            <div className="rounded-xl bg-theme-error/8 border border-theme-error/30 px-3 py-2.5">
              <p className="text-[11px] text-theme-error leading-relaxed">
                Couldn't check for updates: {updateState.error}
              </p>
              <Tooltip content="Retry update check" placement="bottom">
                <button
                  type="button"
                  onClick={checkForUpdates}
                  disabled={updateChecking}
                  className="relative mt-2 inline-flex items-center gap-1.5 text-xs font-bold py-1.5 px-2.5 rounded-lg bg-theme-accent text-theme-accent-fg hover:brightness-110 disabled:opacity-60 transition-colors"
                >
                  {updateChecking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCw className="w-3.5 h-3.5" />}
                  Retry
                  {updateState?.hasNewerVersion && (
                    <span className="absolute -top-0.5 -right-0.5 block h-1.5 w-1.5 rounded-full bg-theme-accent ring-1 ring-[var(--theme-popup-bg)]" />
                  )}
                </button>
              </Tooltip>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2">
              <div className="flex items-center gap-2 text-theme-fg">
                {updateChecking ? (
                  <><Loader2 className="w-3.5 h-3.5 animate-spin text-theme-accent" /><span className="text-xs">Checking…</span></>
                ) : updateState?.latest ? (
                  <><Check className="w-3.5 h-3.5 text-theme-success" /><span className="text-xs">Up to date — v{updateState.current} (latest v{updateState.latest})</span></>
                ) : (
                  <><AlertTriangle className="w-3.5 h-3.5 text-theme-dim" /><span className="text-xs text-theme-dim">Not checked yet</span></>
                )}
              </div>
              {updateState?.lastCheckAt && !updateChecking && (
                <p className="text-[10px] text-theme-dim">Last checked {new Date(updateState.lastCheckAt).toLocaleString()}</p>
              )}
              <Tooltip content="Check GitHub releases for updates" placement="bottom">
                <button
                  type="button"
                  onClick={checkForUpdates}
                  disabled={updateChecking}
                  className="relative inline-flex items-center gap-1.5 text-xs font-bold py-1.5 px-3 rounded-lg bg-theme-accent text-theme-accent-fg hover:brightness-110 disabled:opacity-60 disabled:cursor-not-allowed transition-colors"
                >
                  {updateChecking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCw className="w-3.5 h-3.5" />}
                  Check for updates
                  {updateState?.hasNewerVersion && (
                    <span className="absolute -top-0.5 -right-0.5 block h-1.5 w-1.5 rounded-full bg-theme-accent ring-1 ring-[var(--theme-popup-bg)]" />
                  )}
                </button>
              </Tooltip>
            </div>
          )}

          {/* Skipped-version control: only shown when a version is currently skipped */}
          {updateState?.skippedVersion && (
            <div className="mt-3 pt-3 border-t border-theme-border">
              <label className="text-[10px] text-theme-dim uppercase font-bold tracking-widest">Skipped version</label>
              <div className="flex items-center gap-1.5 mt-1.5">
                <span className="flex-1 min-w-0 inline-flex items-center gap-1.5 text-xs text-theme-fg bg-theme-bg border border-theme-border rounded-lg py-1.5 px-2.5">
                  <Check className="w-3.5 h-3.5 text-theme-success flex-shrink-0" />
                  Skipping v{updateState.skippedVersion}
                </span>
                <Tooltip content="Clear skipped version — get notified again" placement="bottom">
                  <button
                    type="button"
                    onClick={clearSkippedVersion}
                    aria-label="Clear skipped version — get notified again"
                    className="inline-flex items-center justify-center w-7 h-7 rounded-lg bg-theme-bg border border-theme-border text-theme-error hover:border-theme-error transition-colors"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </Tooltip>
              </div>
            </div>
          )}

          {/* Update Source (Feature 39) */}
          <div className="mt-3 pt-3 border-t border-theme-border">
            <div className="flex items-center justify-between">
              <div>
                <Tooltip content="Select download source for release artifacts and updates" placement="top">
                  <span
                    className="text-[10px] text-theme-dim uppercase font-bold tracking-widest block"
                  >
                    Update Source
                  </span>
                </Tooltip>
                <span className="text-[11px] text-theme-dim">
                  Release channel used to fetch updates and release notes
                </span>
              </div>
              <select
                aria-label="Update source"
                value={updateSource}
                onChange={(e) => handleSourceChange(e.target.value as UpdateSourceChoice)}
                className="text-xs bg-theme-bg border border-theme-border rounded-lg py-1 px-2.5 text-theme-fg hover:border-theme-accent focus:outline-none transition-colors"
              >
                <option value="auto">Automatic</option>
                <option value="github">GitHub Releases</option>
                <option value="cnb">CNB (Asia)</option>
              </select>
            </div>
          </div>

          {/* Startup Check Control */}
          <div className="mt-3 pt-3 border-t border-theme-border">
            <div className="flex items-center justify-between">
              <Tooltip content="Automatically check GitHub for a newer release when the app starts" placement="top">
                <span
                  className="text-[10px] text-theme-dim uppercase font-bold tracking-widest"
                >Check on startup</span>
              </Tooltip>
              <Tooltip content="Toggle automatic update checking when OmniTerm launches" placement="left">
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...appSettings, checkUpdatesOnStartup: !appSettings.checkUpdatesOnStartup }
                    setAppSettings(next)
                    window.omnitermAPI.settings.save(next)
                  }}
                  className={`w-14 h-6 rounded-lg border text-[11px] font-bold transition-colors ${
                    appSettings.checkUpdatesOnStartup
                      ? 'bg-theme-accent/15 border-theme-accent text-theme-accent'
                      : 'bg-theme-bg border-theme-border text-theme-dim hover:text-theme-fg'
                  }`}
                >
                  {appSettings.checkUpdatesOnStartup ? 'ON' : 'OFF'}
                </button>
              </Tooltip>
            </div>
          </div>
        </div>
      </div>
  )
}

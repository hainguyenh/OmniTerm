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
import { AlertTriangle, Check, Download, Loader2, RotateCw } from 'lucide-react'
import { Row, Section, Select, Toggle } from '../ide/features/settings/components/Form'
import styles from '../ide/features/settings/pages/OmniTerm.module.css'
import { Button, IconButton } from '../ide/ui'
import { useProject } from '../ide/platform/project'
import { saveUpdateSource, type UpdateSourceChoice } from '../workbench/updater'

const UPDATE_SOURCES = [
  { value: 'auto', label: 'Automatic' },
  { value: 'github', label: 'GitHub Releases' },
  { value: 'cnb', label: 'CNB (Asia)' },
] as const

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
  const dot = <span className={styles.pillOk} aria-hidden="true">new</span>
  return (
    <div className={styles.page}>
      <Section title="Application Updates">
        <div className={styles.stack}>
          <p className={styles.note}>
            Opt-in only — OmniTerm never contacts a server for updates unless you ask it to here, or switch on the startup check below.
          </p>
          {updateState?.updateAvailable ? (
            <div className={`${styles.box} ${styles.stack}`}>
              <div className={`${styles.inline} ${styles.ok}`}>
                <Download className={styles.icon} aria-hidden="true" />
                <span className={styles.title}>Update available — v{updateState.latest}</span>
              </div>
              <p className={styles.note}>
                You're on v{updateState.current}. {updateState.isPortable ? 'Download the portable update.' : 'Download the installer.'}
              </p>

              {updateState.downloadStatus && <p className={styles.note} role="status">{updateState.downloadStatus}</p>}

              {installerChoiceOpen ? (
                <>
                  <p>How would you like to install the update?</p>
                  <div className={styles.inline}>
                    <Button variant="primary" title="Download update and launch installer immediately" disabled={updateChecking} onClick={() => handleDownloadInstaller(true)}>
                      Install now
                    </Button>
                    <Button title="Download update in background and install upon exiting" disabled={updateChecking} onClick={() => handleDownloadInstaller(false)}>
                      On exit
                    </Button>
                  </div>
                </>
              ) : (
                <div className={styles.inline}>
                  {nativeReady ? (
                    /* Signed build: the updater verifies and installs natively, then relaunches. */
                    <Button variant="primary" title="Verify, install and relaunch — no manual download" disabled={nativeInstalling || updateChecking} onClick={() => void runNativeInstall()}>
                      {nativeInstalling ? <Loader2 className={`${styles.icon} animate-spin`} /> : <Download className={styles.icon} />}
                      Download & install
                    </Button>
                  ) : (
                    <>
                      <Button
                        variant="primary"
                        title={updateState.isPortable ? 'Download portable zip archive' : 'Install latest update'}
                        disabled={updateChecking}
                        onClick={updateState.isPortable ? handleDownloadPortable : () => setInstallerChoiceOpen(true)}
                      >
                        <Download className={styles.icon} />
                        {updateState.isPortable ? 'Download update' : 'Install update'}
                      </Button>
                      <Button title={`Ignore notification for version ${updateState.latest}`} disabled={updateChecking} onClick={skipThisVersion}>
                        Skip v{updateState.latest}
                      </Button>
                    </>
                  )}
                </div>
              )}
            </div>
          ) : updateState?.error ? (
            <div className={`${styles.box} ${styles.stack}`}>
              <p className={styles.error}>Couldn't check for updates: {updateState.error}</p>
              <div className={styles.inline}>
                <Button variant="primary" title="Retry update check" disabled={updateChecking} onClick={checkForUpdates}>
                  {updateChecking ? <Loader2 className={`${styles.icon} animate-spin`} /> : <RotateCw className={styles.icon} />}
                  Retry
                </Button>
                {updateState.hasNewerVersion && dot}
              </div>
            </div>
          ) : (
            <>
              <div className={styles.inline}>
                {updateChecking ? (
                  <><Loader2 className={`${styles.icon} animate-spin`} /><span>Checking…</span></>
                ) : updateState?.latest ? (
                  <><Check className={`${styles.icon} ${styles.ok}`} /><span>Up to date — v{updateState.current} (latest v{updateState.latest})</span></>
                ) : (
                  <><AlertTriangle className={styles.icon} /><span className={styles.note}>Not checked yet</span></>
                )}
              </div>
              {updateState?.lastCheckAt && !updateChecking && (
                <p className={styles.note}>Last checked {new Date(updateState.lastCheckAt).toLocaleString()}</p>
              )}
              <div className={styles.inline}>
                <Button variant="primary" title="Check GitHub releases for updates" disabled={updateChecking} onClick={checkForUpdates}>
                  {updateChecking ? <Loader2 className={`${styles.icon} animate-spin`} /> : <RotateCw className={styles.icon} />}
                  Check for updates
                </Button>
                {updateState?.hasNewerVersion && dot}
              </div>
            </>
          )}
        </div>

        {/* Skipped-version control: only shown when a version is currently skipped */}
        {updateState?.skippedVersion && (
          <Row label="Skipped version">
            <span>Skipping v{updateState.skippedVersion}</span>
            <IconButton icon="close" title="Clear skipped version — get notified again" onClick={clearSkippedVersion} />
          </Row>
        )}

        <Row label="Update source" hint="Release channel used to fetch updates and release notes">
          <Select aria-label="Update source" value={updateSource} options={UPDATE_SOURCES} onChange={handleSourceChange} />
        </Row>

        <Toggle
          label="Check on startup"
          hint="Automatically check GitHub for a newer release when the app starts"
          checked={!!appSettings.checkUpdatesOnStartup}
          onChange={(checkUpdatesOnStartup) => {
            const next = { ...appSettings, checkUpdatesOnStartup }
            setAppSettings(next)
            window.omnitermAPI.settings.save(next)
          }}
        />
      </Section>
    </div>
  )
}

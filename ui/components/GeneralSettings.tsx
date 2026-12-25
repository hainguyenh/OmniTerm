import React from 'react'
import { FileText } from 'lucide-react'
import type { Workspace } from '../domain'
import { Row, Section, Select, Toggle } from '../ide/features/settings/components/Form'
import styles from '../ide/features/settings/pages/OmniTerm.module.css'
import { Button, Input } from '../ide/ui'
import { pickShell, type ShellOption } from '../shellOptions'
import type { UseDialogReturn } from '../hooks/useDialog'
import {
  decodeWorkspaceSelection,
  defaultWorkspaceToSelection,
  encodeWorkspaceSelection,
  type DefaultWorkspaceSetting,
} from '../utils/workspaceSelection'
import { DEFAULT_LAUNCH, setAgentViewMode, useAgentViewMode } from '../workbench/sessions/chatViewMode'
import AttachmentsSettings from './AttachmentsSettings'
import ExcludedExtsSettings from './ExcludedExtsSettings'
import SettingsBackupSection from './SettingsBackupSection'

const MIN_OPEN_FILE_MB = 1
const MAX_OPEN_FILE_MB = 25

const RENEW_STRATEGIES = [
  { value: 'reopen', label: 'Restart session with profile in current folder (default)' },
  { value: 'new-command', label: 'Start a new conversation in the agent (/clear, /new)' },
] as const

const defaultWorkspaceOptionValue = (setting: DefaultWorkspaceSetting | undefined): string => {
  if (!setting) return 'unset'
  if (setting.mode === 'home') return 'home'
  const selection = defaultWorkspaceToSelection(setting)
  return selection ? `sel:${selection}` : 'unset'
}

const parseDefaultWorkspaceOption = (value: string): DefaultWorkspaceSetting | undefined => {
  if (value === 'unset') return undefined
  if (value === 'home') return { mode: 'home' }
  const decoded = decodeWorkspaceSelection(value.slice(4))
  return decoded?.folderId
    ? { mode: 'folder', workspaceId: decoded.workspaceId, folderId: decoded.folderId }
    : { mode: 'workspace', workspaceId: decoded?.workspaceId ?? '' }
}

/** The workspace choices; a saved one that no longer exists reads as "Last used". */
const workspaceOptions = (workspaces: readonly Workspace[]) => [
  { value: 'unset', label: 'Last used' },
  { value: 'home', label: 'System home' },
  ...workspaces.flatMap((workspace) => {
    const root = `sel:${encodeWorkspaceSelection(workspace.id)}`
    if (!workspace.folders?.length) return [{ value: root, label: workspace.name, verbatim: true }]
    return [
      { value: root, label: `${workspace.name} (root)`, verbatim: true },
      ...workspace.folders.map((folder) => ({
        value: `sel:${encodeWorkspaceSelection(workspace.id, folder.id)}`,
        label: `${workspace.name} / ${folder.name}`,
        verbatim: true,
      })),
    ]
  }),
]

/** The feature sections of the page; each Settings page shows the one or ones of its feature. */
export type GeneralSettingsSection = 'terminal' | 'agents' | 'git' | 'files' | 'backup'

const ALL_SECTIONS: readonly GeneralSettingsSection[] = ['terminal', 'agents', 'git', 'files', 'backup']

interface GeneralSettingsProps {
  appSettings: any
  setAppSettings: (settings: any) => void
  shellOptions: ShellOption[]
  workspaces?: Workspace[]
  onCloseSettings: () => void
  showAlert?: UseDialogReturn['showAlert']
  /** The sections to show; all of them by default. */
  sections?: readonly GeneralSettingsSection[]
  /** The page already titles the part this is in: the Git section then has no title of its own. */
  titledByPage?: boolean
}

const GeneralSettings: React.FC<GeneralSettingsProps> = ({
  appSettings,
  setAppSettings,
  shellOptions,
  workspaces = [],
  onCloseSettings,
  showAlert,
  sections = ALL_SECTIONS,
  titledByPage,
}) => {
  const launchMode = useAgentViewMode(DEFAULT_LAUNCH)
  const shows = (section: GeneralSettingsSection) => sections.includes(section)
  const patch = (fields: Record<string, unknown>) => {
    setAppSettings({ ...appSettings, ...fields })
    window.omnitermAPI.settings.save(fields)
  }

  const workspaceChoices = workspaceOptions(workspaces)
  const workspaceValue = defaultWorkspaceOptionValue(appSettings.defaultWorkspace)

  return (
    <div className={styles.page}>
      {shows('terminal') && import.meta.env.DEV && (
        <div className={`${styles.inline} ${styles.end}`}>
          <Button
            size="small"
            title="Open application log directory"
            onClick={() => { onCloseSettings(); window.omnitermAPI.app.revealLog() }}
          >
            <FileText className={styles.icon} aria-hidden="true" />
            Open log
          </Button>
        </div>
      )}

      {shows('terminal') && (
        <Section title="Terminal & Shell">
          <Row label="Default Terminal">
            <Select
              aria-label="Default Terminal"
              value={pickShell(shellOptions, appSettings.defaultShell)}
              options={shellOptions.map((option) => ({ value: option.id, label: option.label, verbatim: true }))}
              onChange={(defaultShell) => patch({ defaultShell })}
            />
          </Row>
          <Row label="Default workspace for new terminals">
            <Select
              aria-label="Default workspace for new terminals"
              value={workspaceChoices.some((option) => option.value === workspaceValue) ? workspaceValue : 'unset'}
              options={workspaceChoices}
              onChange={(value) => patch({ defaultWorkspace: parseDefaultWorkspaceOption(value) })}
            />
          </Row>
          <Toggle
            label="Command completion"
            hint="Show the shell's inline suggestions (PowerShell). Turn off if typing with a Windows IME such as Vietnamese Telex repeats text. Applies to new panes."
            checked={appSettings.commandCompletion ?? true}
            onChange={(commandCompletion) => patch({ commandCompletion })}
          />
          <Toggle
            label="Don't ask before closing connected terminals"
            hint="Close connected terminal sessions without showing the Close Terminal dialog."
            checked={appSettings.skipTerminalCloseConfirm ?? false}
            onChange={(skipTerminalCloseConfirm) => patch({ skipTerminalCloseConfirm })}
          />
        </Section>
      )}

      {shows('agents') && (
        <Section title="AI Agents">
          <Toggle
            label="Open new AI agent sessions in chat by default"
            hint="Quick start opens a new chat instead of a terminal. Named shell profiles still use a terminal."
            checked={launchMode === 'chat'}
            onChange={(chat) => setAgentViewMode(DEFAULT_LAUNCH, chat ? 'chat' : 'terminal')}
          />
          <Row
            label="AI Agent Renew Strategy"
            hint="Choose action when clicking the refresh button on an active agent session."
          >
            <Select
              aria-label="AI Agent Renew Strategy"
              value={appSettings.agentRenewStrategy ?? 'reopen'}
              options={RENEW_STRATEGIES}
              onChange={(agentRenewStrategy) => patch({ agentRenewStrategy })}
            />
          </Row>
        </Section>
      )}

      {shows('git') && (
        <Section title={titledByPage ? undefined : 'Git Utilities'}>
          <Toggle
            label="Enable Git utilities"
            hint="Show the Git button in the Activity Bar and the repository branch indicator in the session footer."
            checked={appSettings.gitUtilEnabled ?? true}
            onChange={(gitUtilEnabled) => patch({ gitUtilEnabled })}
          />
        </Section>
      )}

      {shows('files') && (
        <>
          <Section title="Files">
            <Row label="Max file size to open" htmlFor="max-open-file-mb">
              <Input
                id="max-open-file-mb"
                type="number"
                min={MIN_OPEN_FILE_MB}
                max={MAX_OPEN_FILE_MB}
                step={1}
                value={appSettings.maxOpenFileMb ?? MIN_OPEN_FILE_MB}
                onChange={(e) => {
                  const parsed = Number.parseInt(e.target.value, 10)
                  patch({
                    maxOpenFileMb: Number.isFinite(parsed)
                      ? Math.min(MAX_OPEN_FILE_MB, Math.max(MIN_OPEN_FILE_MB, parsed))
                      : MIN_OPEN_FILE_MB,
                  })
                }}
                className={styles.number}
              />
              <span className={styles.note}>MB — applies to the file viewer and editor</span>
            </Row>
            <ExcludedExtsSettings
              excluded={appSettings.excludedViewableExts ?? []}
              onChange={(excludedViewableExts) => patch({ excludedViewableExts })}
            />
          </Section>
          <AttachmentsSettings largePaste={appSettings.largePaste} onLargePasteChange={(largePaste) => patch({ largePaste })} />
        </>
      )}

      {shows('backup') && <SettingsBackupSection showAlert={showAlert} />}
    </div>
  )
}

export default GeneralSettings

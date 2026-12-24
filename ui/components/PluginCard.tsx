import styles from '../ide/features/settings/pages/OmniTerm.module.css'
import { Icon, Toggle } from '../ide/ui'
import { builtinPluginIcon } from '../workbench/plugins/builtinPluginIcons'

function StatusPill({ plugin }: { plugin: PluginDescriptor }) {
  if (plugin.status === 'loaded') return <span className={styles.pillOk}>Running</span>
  if (plugin.status === 'error') return <span className={styles.pillError}>Error</span>
  if (plugin.status === 'incompatible') return <span className={styles.pillError}>Incompatible</span>
  return <span className={styles.pill}>Disabled</span>
}

interface PluginCardProps {
  plugin: PluginDescriptor
  busy: boolean
  /** Opens the plugin's settings page; absent when it has none (or it is not available now). */
  onConfigure?: () => void
  /** Why it cannot be switched on yet. */
  blocked?: string
  onToggle(): void
}

/**
 * One built-in feature, after the prototype's `.plug` row: icon, name, version, source and state
 * pills, description, package id, a Configure link and the enable switch. Disabled plugins dim.
 */
export function PluginCard({ plugin, busy, onConfigure, blocked, onToggle }: PluginCardProps) {
  return (
    <div
      data-testid="plugin-card"
      className={`${styles.box} ${styles.inline} ${plugin.enabled ? '' : styles.dimmed}`}
    >
      <span aria-hidden><Icon name={builtinPluginIcon(plugin.id)} size={20} /></span>
      <div className={styles.fill}>
        <div className={styles.inline}>
          <b className={styles.title}>{plugin.name}</b>
          <span className={styles.note}>{plugin.version}</span>
          <span className={styles.pill}>{plugin.source === 'bundled' ? 'Bundled' : 'User'}</span>
          <StatusPill plugin={plugin} />
        </div>
        {plugin.description && <div className={styles.note}>{plugin.description}</div>}
        {plugin.error && <div className={styles.error}>{plugin.error}</div>}
        {blocked && <div className={styles.note}>{blocked}</div>}
        {/* Wraps rather than truncates: a touch screen has no hover to read the rest. */}
        <div className={`${styles.note} ${styles.mono}`}>
          {plugin.id}
          {plugin.permissions.length > 0 && ` · ${plugin.permissions.join(', ')}`}
        </div>
      </div>
      {onConfigure && (
        <button type="button" onClick={onConfigure} className={styles.link}>
          Configure
        </button>
      )}
      <Toggle
        aria-label={`${plugin.enabled ? 'Disable' : 'Enable'} ${plugin.name}`}
        checked={plugin.enabled}
        disabled={busy || plugin.status === 'incompatible' || !!blocked}
        onChange={() => onToggle()}
      />
    </div>
  )
}

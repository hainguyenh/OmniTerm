import { useEffect, useState } from 'react'

import { Row } from '../ide/features/settings/components/Form'
import styles from '../ide/features/settings/pages/OmniTerm.module.css'
import { IconButton, Input } from '../ide/ui'

const COMMON_VIEWABLE_EXTS = ['txt', 'md', 'log', 'json', 'yaml', 'yml', 'xml', 'csv', 'ini', 'env']

/**
 * The file types the built-in viewer leaves closed: the user's own list, plus the locked ones the
 * app always excludes (shown on demand).
 */
export default function ExcludedExtsSettings({ excluded, onChange }: {
  excluded: string[]
  onChange: (excluded: string[]) => void
}) {
  const [systemExcluded, setSystemExcluded] = useState<string[]>([])
  useEffect(() => { void window.omnitermAPI.settings.systemExcludedViewExts().then(setSystemExcluded) }, [])
  const [customExt, setCustomExt] = useState('')
  const [showSystemExcluded, setShowSystemExcluded] = useState(false)

  const add = (raw: string) => {
    const ext = raw.trim().replace(/^\./, '').toLowerCase()
    if (!ext || systemExcluded.includes(ext) || excluded.includes(ext)) { setCustomExt(''); return }
    onChange([...excluded, ext])
    setCustomExt('')
  }

  const suggestions = COMMON_VIEWABLE_EXTS.filter((e) => !excluded.includes(e) && !systemExcluded.includes(e))

  return (
    <Row
      label="Excluded file types"
      stacked
      hint="Hide extensions from the built-in file viewer, on top of the types the app always excludes."
    >
      <div className={`${styles.stack} ${styles.grow}`}>
        <div className={styles.inline}>
          <Input
            list="excluded-ext-suggestions"
            value={customExt}
            onChange={(e) => setCustomExt(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(customExt) } }}
            aria-label="Extension to exclude"
            placeholder="Type an extension (e.g. rst, log)"
            className={styles.field}
          />
          <datalist id="excluded-ext-suggestions">
            {suggestions.map((ext) => <option key={ext} value={ext} />)}
          </datalist>
          <IconButton
            icon="plus"
            title="Add extension to exclude list"
            shortcut="Enter"
            disabled={!customExt.trim()}
            onClick={() => add(customExt)}
          />
          {systemExcluded.length > 0 && (
            <span className={styles.popupAnchor}>
              <IconButton
                icon="info"
                title="Show system-locked excluded file types"
                aria-expanded={showSystemExcluded}
                onClick={() => setShowSystemExcluded((v) => !v)}
              />
              {showSystemExcluded && (
                <>
                  <div className="fixed inset-0 z-10" onClick={() => setShowSystemExcluded(false)} />
                  <div className={`${styles.popup} ${styles.popupStart} ${styles.stack}`}>
                    <p className={styles.note}>Always excluded — cannot be changed</p>
                    <div className={styles.inline}>
                      {systemExcluded.map((ext) => <span key={ext} className={styles.note}>.{ext}</span>)}
                    </div>
                  </div>
                </>
              )}
            </span>
          )}
        </div>
        {excluded.length > 0 && (
          <div className={styles.inline}>
            {excluded.map((ext) => (
              <span key={ext} className={styles.chip}>
                .{ext}
                <IconButton
                  icon="close"
                  size="small"
                  iconSize={12}
                  title={`Stop excluding .${ext}`}
                  onClick={() => onChange(excluded.filter((e) => e !== ext))}
                />
              </span>
            ))}
          </div>
        )}
      </div>
    </Row>
  )
}

import { ImagePlus, Trash2 } from 'lucide-react'
import type React from 'react'
import { useRef, useState } from 'react'

import '../../components/customArtPreview.css'
import { Row, Section } from '../../ide/features/settings/components/Form'
import styles from '../../ide/features/settings/pages/OmniTerm.module.css'
import { Button } from '../../ide/ui'
import { useArtDistanceFactor } from './artDistance'
import './headerBusyArt.css'
import { HEADER_LOADING_ART, PACE_SLOTS, resolvePaceArt, usePaceCustomArt } from './headerLoadingArt'
import type { ArtSize, ArtSpeed, DisplayConfig, PaceTier } from './quotaConfig'
import { PACE_TIERS } from './quotaConfig'
import { CheckOption, Segmented } from './settingsControls'

/** Tier names and the used ÷ limit range each one covers (quotaPolicy.headerLoadingTier). */
const TIERS: Record<PaceTier, { label: string; range: string }> = {
  slow: { label: 'Slow', range: '≤40% of limit' },
  onTrack: { label: 'On-track', range: '41–70%' },
  fast: { label: 'Fast', range: '71–85%' },
  overshooting: { label: 'Critical', range: '>85%' },
}
const SPEEDS: ReadonlyArray<{ value: ArtSpeed; text: string }> = [
  { value: 'slow', text: 'Slow (0.6x)' },
  { value: 'normal', text: 'Normal (1x)' },
  { value: 'fast', text: 'Fast (1.6x)' },
]
const ART_SIZES: ReadonlyArray<{ value: ArtSize; text: string }> = [
  { value: 'compact', text: 'compact' },
  { value: 'normal', text: 'normal' },
  { value: 'large', text: 'large' },
]
const MODES: ReadonlyArray<{ value: 'light' | 'dark'; text: string }> = [
  { value: 'dark', text: 'dark' },
  { value: 'light', text: 'light' },
]

/**
 * The "Loading artwork" group: whether a busy agent pane's header shows animated artwork (off keeps
 * the plain running dots), one card per quota tier with a Light and a Dark slot to upload over the
 * built-in GIF, the speed and size, and a live preview of all four tiers as the header draws them.
 */
export function LoadingArtSettings({ display, onChange, refreshCustomArt }: {
  display: DisplayConfig
  onChange: (display: DisplayConfig) => void
  refreshCustomArt: () => void
}) {
  const { paceArt, refresh: refreshPaceArt } = usePaceCustomArt()
  const [previewMode, setPreviewMode] = useState<'light' | 'dark'>('dark')
  const speed = display.artSpeed ?? 'normal'
  const size = display.artSize ?? 'normal'
  const onRefresh = () => { refreshPaceArt(); refreshCustomArt() }

  return (
    <div className={styles.page}>
      <CheckOption
        label="Agent loading artwork"
        note={display.customArtSession ? 'animated art while an agent works' : 'off: plain running dots'}
        hint="Shown in a busy agent pane's header. The tier follows how much of the 5h limit is used."
        checked={display.customArtSession}
        onChange={() => onChange({ ...display, customArtSession: !display.customArtSession })}
      />
      {display.customArtSession && (
        <section className={styles.page} aria-label="Custom agent session artwork">
          <Section title="Tiers">
            <div className={styles.stack}>
              <p className={styles.note}>Upload an image or GIF on any slot to replace that built-in animation; the bin brings the built-in back.</p>
              <div className={styles.tierGrid}>
                {PACE_TIERS.map((tier) => (
                  <div key={tier} className={styles.artCard}>
                    <div className={styles.slots}>
                      <PaceSlotCard tier={tier} mode="light" customUrl={paceArt[tier].light} onRefresh={onRefresh} />
                      <PaceSlotCard tier={tier} mode="dark" customUrl={paceArt[tier].dark} onRefresh={onRefresh} />
                    </div>
                    <div className={styles.tierCaption}>
                      <span className={styles.title}>{TIERS[tier].label}</span>
                      <span className={styles.note}>{TIERS[tier].range}</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </Section>

          <Section title="Motion">
            <Row label="Speed">
              <Segmented label="Speed" options={SPEEDS} value={speed} onChange={(artSpeed) => onChange({ ...display, artSpeed })} />
            </Row>
            <Row label="Size">
              <Segmented label="Size" options={ART_SIZES} value={size} onChange={(artSize) => onChange({ ...display, artSize })} />
            </Row>
          </Section>

          <Section title="Artwork preview">
            <div className={styles.stack}>
              <Segmented label="Preview mode" options={MODES} value={previewMode} onChange={setPreviewMode} />
              <div className={`art-preview-panel ${styles.artStrip}`} data-art-mode={previewMode} aria-label="Loading artwork preview">
                {PACE_TIERS.map((tier) => (
                  <div key={tier} className={styles.stripRow}>
                    <span className={styles.stripLabel}>{TIERS[tier].label}</span>
                    <span className={styles.stripTrack}>
                      <ArtPreviewItem
                        tier={tier}
                        size={size}
                        speed={speed}
                        previewMode={previewMode}
                        paceArt={paceArt}
                      />
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </Section>
        </section>
      )}
    </div>
  )
}

function ArtPreviewItem({
  tier,
  size,
  speed,
  previewMode,
  paceArt,
}: {
  tier: PaceTier
  size: ArtSize
  speed: ArtSpeed
  previewMode: 'light' | 'dark'
  paceArt: Record<PaceTier, { light: string | null; dark: string | null }>
}) {
  const containerRef = useRef<HTMLSpanElement>(null)
  const distanceFactor = useArtDistanceFactor(containerRef)
  return (
    <span
      ref={containerRef}
      className={`aq-busy-art aq-busy-art-${tier} aq-art-size-${size} aq-art-speed-${speed}`}
      data-testid={`art-preview-${tier}`}
      style={distanceFactor !== undefined ? ({ '--aq-art-distance-factor': distanceFactor } as React.CSSProperties) : undefined}
    >
      <img src={resolvePaceArt(tier, previewMode, paceArt)} alt="" aria-hidden="true" draggable="false" />
    </span>
  )
}

function PaceSlotCard({ tier, mode, customUrl, onRefresh }: {
  tier: PaceTier
  mode: 'light' | 'dark'
  customUrl: string | null
  onRefresh: () => void
}) {
  const [uploading, setUploading] = useState(false)
  const slot = PACE_SLOTS[tier][mode]
  const alt = `${TIERS[tier].label} ${mode} mode artwork`

  const upload = async () => {
    setUploading(true)
    try {
      await window.omnitermAPI.customArt.upload(slot)
      onRefresh()
    } catch {
      // User cancelled the file picker.
    } finally {
      setUploading(false)
    }
  }

  const remove = async () => {
    try {
      await window.omnitermAPI.customArt.remove(slot)
      onRefresh()
    } catch {
      // Keep the current preview on a removal error.
    }
  }

  return (
    <div className={`art-preview-panel ${styles.slotPanel}`} data-art-mode={mode}>
      <span className="art-preview-panel__mode">{mode}</span>
      <div className={`art-preview-panel__canvas ${styles.slotCanvas}`}>
        <img src={customUrl ?? HEADER_LOADING_ART[tier][mode]} alt={alt} className={`art-preview-panel__image ${styles.slotImage}`} />
      </div>
      <div className={styles.slotActions}>
        <Button size="small" title={`Upload ${alt}`} aria-label={`Upload ${alt}`} onClick={() => void upload()} disabled={uploading}>
          <ImagePlus className={styles.icon} aria-hidden="true" />
          {uploading ? '…' : customUrl ? 'Replace' : 'Upload'}
        </Button>
        {customUrl && (
          <Button
            size="small"
            variant="ghost"
            title={`Remove custom ${alt}`}
            aria-label={`Remove custom ${alt}`}
            onClick={() => void remove()}
            disabled={uploading}
          >
            <Trash2 className={styles.icon} aria-hidden="true" />
          </Button>
        )}
      </div>
    </div>
  )
}

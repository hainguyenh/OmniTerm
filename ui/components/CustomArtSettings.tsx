import React, { useState } from 'react'
import { ImagePlus, RotateCcw, Save } from 'lucide-react'
import { DefaultIdleArt, DefaultLoadingArt } from '../assets/defaultArt'
import { Section } from '../ide/features/settings/components/Form'
import styles from '../ide/features/settings/pages/OmniTerm.module.css'
import { Button, IconButton } from '../ide/ui'
import './customArtPreview.css'

/**
 * Settings section for uploading custom pane art (idle + loading).
 *
 * Users can upload their own images/GIFs for the idle pane and connecting overlay, replacing the
 * built-in defaults. Uploaded files are stored in the app data directory by the Rust backend.
 *
 * The section is collapsed by default to save space.
 */

interface CustomArtSettingsProps {
  /** Current custom art URLs (null = use defaults). */
  idleArtUrlLight: string | null
  idleArtUrlDark: string | null
  loadingArtUrlLight: string | null
  loadingArtUrlDark: string | null
  /** Called after upload/remove so the parent refreshes its state. */
  onArtChanged: () => void
}

type ArtSlot = 'idle-light' | 'idle-dark' | 'loading-light' | 'loading-dark'

const CustomArtSettings: React.FC<CustomArtSettingsProps> = ({
  idleArtUrlLight, idleArtUrlDark, loadingArtUrlLight, loadingArtUrlDark, onArtChanged,
}) => {
  const [uploading, setUploading] = useState<ArtSlot | null>(null)
  const [showTooltip, setShowTooltip] = useState(false)

  /** Tracks which slots have unsaved changes (freshly uploaded this session). */
  const [pendingSlots, setPendingSlots] = useState<Set<ArtSlot>>(new Set())

  const handleUpload = async (slot: ArtSlot) => {
    setUploading(slot)
    try {
      await window.omnitermAPI.customArt.upload(slot)
      setPendingSlots(prev => new Set(prev).add(slot))
      onArtChanged()
    } catch {
      // User cancelled the dialog or an error occurred — silently ignore.
    } finally {
      setUploading(null)
    }
  }

  const handleRemove = async (slot: ArtSlot) => {
    try {
      await window.omnitermAPI.customArt.remove(slot)
      setPendingSlots(prev => {
        const next = new Set(prev)
        next.delete(slot)
        return next
      })
      onArtChanged()
    } catch {
      // Ignore
    }
  }

  const handleSave = () => {
    // Refresh to ensure the latest art is loaded everywhere, then clear pending state.
    onArtChanged()
    setPendingSlots(new Set())
  }

  const hasAnyCustom = !!(idleArtUrlLight || idleArtUrlDark || loadingArtUrlLight || loadingArtUrlDark)
  const hasPendingChanges = pendingSlots.size > 0

  return (
    <div className={styles.page}>
      <Section title="Custom Pane Art">
        <div className={styles.stack}>
          <div className={styles.inline}>
            <p className={`${styles.note} ${styles.grow}`}>
              Upload custom images or GIFs for idle and connecting panes in Light and Dark modes (max 2 MB). Busy agent session art is configured in Agent Quota.
            </p>
            {/* Info button with its explanation, on hover or on a tap */}
            <span className={styles.popupAnchor}>
              <IconButton
                icon="info"
                title="Upload custom images (max 2 MB) for idle and loading panes"
                aria-label="Pane Art info"
                onMouseEnter={() => setShowTooltip(true)}
                onMouseLeave={() => setShowTooltip(false)}
                onClick={(e) => { e.stopPropagation(); setShowTooltip(v => !v) }}
              />
              {showTooltip && (
                <div className={`${styles.popup} ${styles.popupEnd}`}>
                  Upload custom images or GIFs to replace the default idle and loading pane art. Light and Dark mode each have separate slots. Max file size: 2 MB.
                </div>
              )}
            </span>
          </div>

          <div className={styles.artGrid}>
            <ArtCard
              label="Idle (Light)"
              description="Empty panes in Light theme"
              mode="light"
              customUrl={idleArtUrlLight}
              defaultPreview={<DefaultIdleArt dark={false} />}
              uploading={uploading === 'idle-light'}
              isPending={pendingSlots.has('idle-light')}
              onUpload={() => handleUpload('idle-light')}
              onRemove={() => handleRemove('idle-light')}
            />

            <ArtCard
              label="Idle (Dark)"
              description="Empty panes in Dark theme"
              mode="dark"
              customUrl={idleArtUrlDark}
              defaultPreview={<DefaultIdleArt dark={true} />}
              uploading={uploading === 'idle-dark'}
              isPending={pendingSlots.has('idle-dark')}
              onUpload={() => handleUpload('idle-dark')}
              onRemove={() => handleRemove('idle-dark')}
            />

            <ArtCard
              label="Loading (Light)"
              description="Connecting in Light theme"
              mode="light"
              customUrl={loadingArtUrlLight}
              defaultPreview={<DefaultLoadingArt dark={false} />}
              uploading={uploading === 'loading-light'}
              isPending={pendingSlots.has('loading-light')}
              onUpload={() => handleUpload('loading-light')}
              onRemove={() => handleRemove('loading-light')}
            />

            <ArtCard
              label="Loading (Dark)"
              description="Connecting in Dark theme"
              mode="dark"
              customUrl={loadingArtUrlDark}
              defaultPreview={<DefaultLoadingArt dark={true} />}
              uploading={uploading === 'loading-dark'}
              isPending={pendingSlots.has('loading-dark')}
              onUpload={() => handleUpload('loading-dark')}
              onRemove={() => handleRemove('loading-dark')}
            />
          </div>

          {/* Save button — shown when there are pending uploads to confirm */}
          {(hasPendingChanges || hasAnyCustom) && (
            <div className={styles.inline}>
              <Button
                variant={hasPendingChanges ? 'primary' : 'secondary'}
                title="Apply and save custom artwork changes"
                onClick={handleSave}
                disabled={!hasPendingChanges}
              >
                <Save className={styles.icon} aria-hidden="true" />
                {hasPendingChanges ? `Save Changes (${pendingSlots.size})` : 'All Saved'}
              </Button>
            </div>
          )}
        </div>
      </Section>
    </div>
  )
}

interface ArtCardProps {
  label: string
  description: string
  mode: 'light' | 'dark'
  customUrl: string | null
  defaultPreview: React.ReactNode
  uploading: boolean
  isPending: boolean
  onUpload: () => void
  onRemove: () => void
}

const ArtCard: React.FC<ArtCardProps> = ({
  label, description, mode, customUrl, defaultPreview, uploading, isPending, onUpload, onRemove,
}) => (
  <div className={isPending ? styles.artCardPending : styles.artCard} data-testid="art-card">
    {/* Preview area */}
    <div className="art-preview-panel aspect-square" data-art-mode={mode}>
      <span className="art-preview-panel__mode">{mode} mode</span>
      {customUrl ? (
        <img
          src={customUrl}
          alt={label}
          className="art-preview-panel__image"
        />
      ) : (
        <div className="art-preview-panel__canvas">
          {defaultPreview}
        </div>
      )}
      {/* Badge */}
      <span className="art-preview-panel__status" data-art-state={isPending ? 'pending' : customUrl ? 'custom' : 'default'}>
        {isPending ? 'Pending' : customUrl ? 'Custom' : 'Default'}
      </span>
    </div>

    {/* Controls */}
    <div className={styles.artFooter}>
      <p className={styles.title}>{label}</p>
      <p className={styles.note}>{description}</p>
      <div className={styles.inline}>
        <Button size="small" title={`Select custom image for ${label}`} onClick={onUpload} disabled={uploading}>
          <ImagePlus className={styles.icon} aria-hidden="true" />
          {uploading ? 'Uploading…' : 'Upload'}
        </Button>
        {customUrl && (
          <Button
            size="small"
            variant="ghost"
            title={`Reset ${label} to default artwork`}
            aria-label={`Reset ${label} to default artwork`}
            onClick={onRemove}
          >
            <RotateCcw className={styles.icon} aria-hidden="true" />
          </Button>
        )}
      </div>
    </div>
  </div>
)

export default CustomArtSettings

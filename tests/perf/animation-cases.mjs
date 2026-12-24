/** The endless animations of the UI, each as the app marks it up and as often as it shows. */
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

const SESSION = 'ui/ide/features/agents/Session.module.css'
const SPINNER = 'ui/ide/ui/Spinner.module.css'
const PROGRESS = 'ui/ide/ui/Feedback.module.css'
const QUOTA = ['ui/features/agent-quota/agentQuota.css', 'ui/features/agent-quota/zoneAnimations.css']
const ART = 'ui/features/agent-quota/headerBusyArt.css'

const TOKENS = `:root { --fg: #c0caf5; --fg-muted: #7a82a8; --fg-subtle: #565f89; --accent: #7aa2f7;
  --warning: #e0af68; --bg-button-primary: #3d59a1; --theme-bg: #1a1b26; --theme-border: #414868;
  --theme-fg: #c0caf5; --ease: ease; --dur: 150ms; --fs-small: 11px; --h-row: 22px; --space-2: 8px }
  body { background: #1a1b26; color: #c0caf5; font: 13px sans-serif; margin: 16px }`

/** Text that never changes, so that a repaint has something around it, as in the app. */
const FILLER = Array.from({ length: 40 }, (_, i) => `<p>made-up line ${i} of a conversation</p>`).join('')

/** A case's style sheets in the checkout at `root`; one that checkout does not have is empty. */
export const sheetsOf = (root, files) =>
  Promise.all(files.map((file) => readFile(join(root, file), 'utf8').catch(() => '')))

/** The page of one case with these style sheets. */
export const pageOf = (sheets, html) => `<!doctype html><meta charset="utf-8"><style>${TOKENS}\n${sheets.join('\n')}</style>
<body><div>${html}</div>${FILLER}</body>`

const ring = `<svg class="spinner" width="12" height="12" viewBox="0 0 24 24">
  <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-opacity="0.2" stroke-width="2.4"/>
  <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>`

/** A pane header's two quota lines in one of the animated zones. */
const lines = (animation) => {
  const line = `<div class="aq-line aq-zone-critical aq-anim-${animation}" style="width: 320px">
    <span class="aq-label">5h</span><div class="aq-track"><span class="aq-used-container">
    <span class="aq-fill" style="width: 80%"></span></span><span class="aq-marker" style="left: 90%"></span></div></div>`
  return { files: QUOTA, html: line + line }
}

/** A still picture in place of the artwork, so that only the travel is measured. */
const STILL = `data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 8 8'><circle cx='4' cy='4' r='4' fill='red'/></svg>`

export const CASES = {
  shimmer: {
    files: [SESSION],
    html: `<span class="shimmer">Ran 1 command · Read 1 file</span>
      <span class="shimmer">Run pnpm test greet</span>`,
  },
  spinner: { files: [SPINNER], html: ring },
  activityDot: { files: [SESSION], html: `<span data-activity="working"><span class="activityMark" style="display:block"></span></span>` },
  progressBar: {
    files: [PROGRESS],
    html: `<div class="progress indeterminate" style="width: 320px"><div class="bar"></div></div>`,
  },
  quotaLightning: lines('lightning'),
  quotaFire: lines('fire'),
  quotaBurning: lines('burning'),
  quotaDanger: lines('danger'),
  quotaPace: { files: QUOTA, html: `<span class="aq-pace aq-pace-animated aq-pace-fast">&gt;&gt;</span>` },
  busyArt: {
    files: [ART],
    html: `<div style="width: 400px; height: 24px"><span class="aq-busy-art aq-busy-art-overshooting">
      <img alt="" src="${STILL.replaceAll('"', '&quot;')}"></span></div>`,
  },
}

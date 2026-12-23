import { usePreviewModeStore } from '../workbench/previews/previewKinds'

import { layoutSizeFor } from './useLayoutSize'

/** Source beside preview does not fit below a desktop width: files open as source there. */
export function applyNarrowDefaults(width: number): void {
  if (layoutSizeFor(width) === 'desktop') return
  usePreviewModeStore.setState({ fallback: 'code' })
}

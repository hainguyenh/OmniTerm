const SMALLEST = 5

interface Box {
  clientWidth: number
  clientHeight: number
}

/** The largest font size, up to `wanted`, at which a screen drawn at `current` fits in `space`. */
export function fitFontSize(current: number, wanted: number, screen: Box, space: Box): number {
  if (!screen.clientWidth || !screen.clientHeight) return current
  const scale = Math.min(space.clientWidth / screen.clientWidth, space.clientHeight / screen.clientHeight)
  // Down to a half: glyph widths are rounded, so an exact fit may be one pixel too wide.
  const size = Math.floor(current * scale * 2) / 2
  return Math.max(SMALLEST, Math.min(wanted, size))
}

/** The light margin a scanner needs, in modules. */
const QUIET = 4

/**
 * A QR code from its rows of modules. Black on white in every theme: a camera needs that contrast,
 * so these two are deliberately not theme colours.
 */
export function QrCodeImage({ rows, label }: { rows: readonly string[]; label: string }) {
  const size = rows.length + 2 * QUIET
  const dark = rows.map((row, y) =>
    Array.from(row, (module, x) => (module === '1' ? `M${x + QUIET} ${y + QUIET}h1v1h-1z` : '')).join(''),
  ).join('')
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" className="w-64 max-w-full h-auto">
      <rect width={size} height={size} fill="white" />
      <path d={dark} fill="black" />
    </svg>
  )
}

/** `plugin:path|*`, worked out in the page with the separator of the computer OmniTerm runs on. */
export function createPaths(separator: () => '/' | '\\') {
  const split = (path: string) => path.split(separator() === '\\' ? /[\\/]+/ : /\/+/)
  const rootOf = (path: string): string => {
    if (separator() === '/') return path.startsWith('/') ? '/' : ''
    const root = /^(?:[a-zA-Z]:[\\/]?|[\\/]{2}|[\\/])/.exec(path)?.[0] ?? ''
    return root.replaceAll('/', '\\')
  }
  const isAbsolute = (path: string) => /[\\/]$/.test(rootOf(path))

  const normalize = (path: string): string => {
    const root = rootOf(path)
    const parts: string[] = []
    for (const part of split(path.slice(root.length))) {
      if (part === '' || part === '.') continue
      if (part !== '..') parts.push(part)
      else if (parts.length > 0 && parts.at(-1) !== '..') parts.pop()
      else if (!root) parts.push(part)
    }
    return root + parts.join(separator()) || '.'
  }

  const trimmed = (path: string) => split(path).filter(Boolean)
  const basename = (path: string, extension?: string): string => {
    const name = trimmed(path).at(-1) ?? ''
    return extension && name.endsWith(extension) ? name.slice(0, -extension.length) : name
  }

  return {
    isAbsolute,
    normalize,
    basename,
    join: (paths: string[]) => normalize(paths.filter(Boolean).join(separator())),
    /** Later absolute paths replace what came before; there is no working directory to add. */
    resolve: (paths: string[]) =>
      normalize(paths.reduce((done, path) => (isAbsolute(path) || !done ? path : `${done}${separator()}${path}`), '')),
    dirname(path: string): string {
      const clean = normalize(path)
      const end = clean.lastIndexOf(separator())
      if (end < 0) return '.'
      return clean.slice(0, Math.max(end, rootOf(clean).length))
    },
    extname(path: string): string {
      const name = basename(path)
      const dot = name.lastIndexOf('.')
      if (dot <= 0) throw new Error('path does not have an extension')
      return name.slice(dot + 1)
    },
  }
}

/** Never reinterpret a URI, network share, drive-relative or virtual path as a local cwd. */
export function localTerminalPath(path: string | null | undefined): string | null {
  if (typeof path !== 'string' || !path || /[\p{Cc}\p{Cf}]/u.test(path)) return null
  const drive = /^[a-z]:[/\\]/i.test(path)
  const local = drive ? path.replaceAll('\\', '/') : path
  const rest = drive ? local.slice(2) : local
  if (!rest.startsWith('/') || rest.startsWith('//') || /[:\\]/.test(rest)) return null
  if (rest.split('/').some(part => part === '..' || part === '.')) return null
  return local
}

/** Use the exact-folder launch route. The folder is data, never shell input or an agent command. */
export function openTerminalHere(folder: string | null | undefined): boolean {
  const cwd = localTerminalPath(folder)
  if (!cwd) return false
  window.dispatchEvent(new CustomEvent('omniterm:new-session', { detail: { cwd } }))
  return true
}

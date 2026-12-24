const USERNAME_MAX = 64
const PASSWORD_MIN = 12
const PASSWORD_MAX = 256
const PORT_MAX = 65535
/** The server's own default (`DEFAULT_PORT` in crates/web-access/src/config.rs). */
export const DEFAULT_PORT = 7681

export type WebAccessField = 'username' | 'password' | 'port'

export interface WebAccessFields {
  username: string
  password: string
  port: string
}

/** Characters as the server counts them: code points, not UTF-16 units. */
const length = (value: string) => [...value].length

/** The port to listen on: a blank field means the default. */
export const chosenPort = (port: string): number => (port.trim() === '' ? DEFAULT_PORT : Number(port))

/** The fields that cannot be saved, in form order. A blank password keeps the stored one, if any. */
export function invalidFields({ username, password, port }: WebAccessFields, configured: boolean): WebAccessField[] {
  const invalid: WebAccessField[] = []
  const name = username.trim()
  if (!name || length(name) > USERNAME_MAX) invalid.push('username')
  const keeps = configured && password === ''
  if (!keeps && (length(password) < PASSWORD_MIN || length(password) > PASSWORD_MAX)) invalid.push('password')
  const typed = port.trim()
  if (typed && (!/^\d{1,5}$/.test(typed) || Number(typed) < 1 || Number(typed) > PORT_MAX)) invalid.push('port')
  return invalid
}

export function errorText(reason: unknown): string {
  if (reason instanceof Error) return reason.message
  if (typeof reason === 'object' && reason !== null && 'message' in reason) return String(reason.message)
  return String(reason)
}

/** An address only this computer can open. */
export const isLoopbackUrl = (url: string): boolean => /^https?:\/\/(127\.|localhost[:/]|\[::1\])/i.test(url)

export const isPortInUse = (message: string): boolean => /in use|eaddrinuse|10048/i.test(message)

/** When a device connected, in the user's own date format; empty when it cannot be read. */
export function formatSince(since: number): string {
  const date = new Date(since)
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString()
}

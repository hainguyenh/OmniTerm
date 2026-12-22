/** The WebSocket wire format of Web Access; the server side is crates/web-access. */

export const MAX_MESSAGE_BYTES = 32 * 1024 * 1024
export const CLOSE_SIGNED_OUT = 4401
export const CLOSE_SWITCHED_OFF = 4403

export interface Hello {
  label: string
  version: string
  os: string
  commands: string[]
}

export type ServerMessage =
  | ({ t: 'hello' } & Hello)
  | { t: 'result'; id: number; ok?: unknown; err?: unknown }
  | { t: 'channel'; id: number; data: unknown }
  | { t: 'event'; name: string; payload: unknown }
  | { t: 'pong' }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

/** Null for anything that is not a message of the protocol. */
export function parseServerMessage(text: string): ServerMessage | null {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    return null
  }
  if (!isRecord(value)) return null
  const valid =
    value.t === 'pong' ||
    ((value.t === 'result' || value.t === 'channel') && typeof value.id === 'number') ||
    (value.t === 'event' && typeof value.name === 'string') ||
    (value.t === 'hello' &&
      typeof value.label === 'string' &&
      typeof value.version === 'string' &&
      typeof value.os === 'string' &&
      Array.isArray(value.commands) &&
      value.commands.every((command) => typeof command === 'string'))
  return valid ? (value as ServerMessage) : null
}

/** A binary frame is a channel id (u32, little endian) followed by the raw bytes. */
export function parseBinaryFrame(frame: ArrayBuffer): { id: number; data: ArrayBuffer } | null {
  if (frame.byteLength < 4) return null
  return { id: new DataView(frame).getUint32(0, true), data: frame.slice(4) }
}

const SERIALIZE_KEY = '__TAURI_TO_IPC_KEY__'

/** The conversions Tauri's own IPC applies to arguments, with channels named as the server expects. */
function replaceArgument(this: unknown, key: string, value: unknown): unknown {
  // `value` has been through `toJSON`; the original tells a Channel from text that looks like one.
  const raw = (this as Record<string, unknown>)[key]
  if (!isRecord(raw)) return value
  if (raw instanceof Uint8Array) return Array.from(raw)
  if (raw instanceof ArrayBuffer) return Array.from(new Uint8Array(raw))
  if (raw instanceof Map) return Object.fromEntries(raw)
  const serialize = raw[SERIALIZE_KEY]
  if (typeof serialize !== 'function') return value
  const serialized: unknown = serialize.call(raw)
  const isChannel = typeof raw.id === 'number' && serialized === `__CHANNEL__:${raw.id}`
  return isChannel ? { $channel: raw.id } : serialized
}

export const serializeInvoke = (id: number, command: string, args: unknown): string =>
  JSON.stringify({ t: 'invoke', id, cmd: command, args }, replaceArgument)

export const exceedsMessageLimit = (text: string): boolean =>
  // A UTF-16 unit is at most 3 bytes of UTF-8, so short text needs no encoding to measure.
  text.length * 3 > MAX_MESSAGE_BYTES && new TextEncoder().encode(text).length > MAX_MESSAGE_BYTES

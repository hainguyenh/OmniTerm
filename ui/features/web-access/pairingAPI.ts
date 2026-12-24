import { invoke } from '@tauri-apps/api/core'

/** A new sign-in link, as its QR code only: the link and its token stay in the backend. */
export interface PairingOffer {
  id: number
  /** Seconds. */
  expiresIn: number
  /** One string per row, `1` for a dark module; no quiet zone. */
  qr: string[]
}

export type PairingStatus =
  | { state: 'waiting' | 'approved'; expiresIn: number }
  | {
    state: 'connected'
    expiresIn: number
    address: string
    browser: string | null
    system: string | null
    attemptsLeft: number
  }
  | { state: 'signedIn' | 'expired' | 'cancelled' | 'tooManyAttempts' }

/** Whether the pairing can still change, so is worth asking about. */
export const isPending = (status: PairingStatus): boolean =>
  status.state === 'waiting' || status.state === 'connected' || status.state === 'approved'

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const isTextOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string'

const notUnderstood = () => new Error('Web Access returned a sign-in this version does not understand.')

function parseOffer(value: unknown): PairingOffer {
  if (isRecord(value) && typeof value.id === 'number' && typeof value.expiresIn === 'number' && Array.isArray(value.qr)) {
    const size = value.qr.length
    const square = (row: unknown) => typeof row === 'string' && row.length === size && /^[01]+$/.test(row)
    if (size > 0 && value.qr.every(square)) return value as unknown as PairingOffer
  }
  throw notUnderstood()
}

function parseStatus(value: unknown): PairingStatus {
  if (isRecord(value)) {
    const timed = typeof value.expiresIn === 'number'
    switch (value.state) {
      case 'signedIn':
      case 'expired':
      case 'cancelled':
      case 'tooManyAttempts':
        return value as unknown as PairingStatus
      case 'waiting':
      case 'approved':
        if (timed) return value as unknown as PairingStatus
        break
      case 'connected':
        if (
          timed && typeof value.address === 'string' && typeof value.attemptsLeft === 'number'
          && isTextOrNull(value.browser) && isTextOrNull(value.system)
        ) {
          return value as unknown as PairingStatus
        }
        break
    }
  }
  throw notUnderstood()
}

/** Desktop only and main window only. */
export const pairingAPI = {
  start: (url: string) => invoke<unknown>('web_access_pair_start', { url }).then(parseOffer),
  status: (id: number) => invoke<unknown>('web_access_pair_status', { id }).then(parseStatus),
  confirm: (id: number, code: string) => invoke<unknown>('web_access_pair_confirm', { id, code }).then(parseStatus),
  cancel: (id: number) => invoke<unknown>('web_access_pair_cancel', { id }),
}

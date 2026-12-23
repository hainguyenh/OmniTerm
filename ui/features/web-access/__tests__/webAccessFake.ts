import type { WebAccessStatus } from '../webAccessAPI'

/** A password made up for each run; no real credential belongs in a test. */
export const testPassword = () => `test-only-${Math.random().toString(36).slice(2)}-pw`

export function webStatus(patch: Partial<WebAccessStatus> = {}): WebAccessStatus {
  return {
    enabled: false,
    running: false,
    configured: false,
    username: '',
    port: 7681,
    network: false,
    urls: [],
    fingerprint: null,
    clients: [],
    error: null,
    ...patch,
  }
}

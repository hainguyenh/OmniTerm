import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'

import { diag } from '../../diag'

export const WEB_ACCESS_FEATURE_ID = 'omniterm.web-access'
/** The id of the former settings page; `executeAction('file.settings', id)` still opens the window. */
export const WEB_ACCESS_PAGE_ID = 'general.webAccess'

export interface WebAccessClient {
  label: string
  address: string
  /** When the device connected, in milliseconds since 1970. */
  since: number
}

export interface WebAccessStatus {
  enabled: boolean
  running: boolean
  /** A username and password are stored. */
  configured: boolean
  username: string
  port: number
  network: boolean
  urls: string[]
  fingerprint: string | null
  clients: WebAccessClient[]
  error: string | null
}

export interface WebAccessConfig {
  username: string
  /** `null` keeps the stored password. */
  password: string | null
  port: number
  network: boolean
}

/** True when this page is OmniTerm served to a browser, where Web Access itself is not offered. */
export function isWebClient(): boolean {
  return document.querySelector('meta[name="omniterm-web"]') !== null
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

const isTextOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string'

function isClient(value: unknown): value is WebAccessClient {
  return isRecord(value) && typeof value.label === 'string' && typeof value.address === 'string' && typeof value.since === 'number'
}

function parseStatus(value: unknown): WebAccessStatus {
  if (
    isRecord(value)
    && typeof value.enabled === 'boolean' && typeof value.running === 'boolean' && typeof value.configured === 'boolean'
    && typeof value.username === 'string' && typeof value.port === 'number' && typeof value.network === 'boolean'
    && Array.isArray(value.urls) && value.urls.every((url) => typeof url === 'string')
    && isTextOrNull(value.fingerprint) && isTextOrNull(value.error)
    && Array.isArray(value.clients) && value.clients.every(isClient)
  ) {
    return value as unknown as WebAccessStatus
  }
  throw new Error('Web Access returned a status this version does not understand.')
}

/** Calls `callback` when the server or the feature switch changed, until the returned function runs. */
function onChanged(callback: () => void): () => void {
  const stops = ['omniterm://web-access-changed', 'omniterm://plugins-changed'].map((name) => {
    const listening = listen(name, () => callback()).catch((error: unknown) => {
      diag.warn('[web-access] could not listen for changes', error)
      return () => {}
    })
    return () => void listening.then((unlisten) => unlisten())
  })
  return () => stops.forEach((stop) => stop())
}

export const webAccessAPI = {
  status: () => invoke<unknown>('web_access_status').then(parseStatus),
  save: (config: WebAccessConfig) => invoke<unknown>('web_access_save', { ...config }).then(parseStatus),
  signOutAll: () => invoke<unknown>('web_access_sign_out_all'),
  /** The built-in feature switch. */
  setEnabled: (enabled: boolean) => invoke<unknown>('omni_plugin_set_enabled', { id: WEB_ACCESS_FEATURE_ID, enabled }),
  onChanged,
}

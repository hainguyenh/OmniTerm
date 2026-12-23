/**
 * OmniTerm's built-in features in the browser's Plugins page. Switching Web Access off from here
 * ends this very connection, so it asks first.
 */
import { useSyncExternalStore } from 'react'

import { WEB_ACCESS_FEATURE_ID } from '../features/web-access/webAccessAPI'
import { tx } from '../ide/platform/i18n'
import { confirm } from '../ide/workbench/messages'
import { registerOmniTermPluginSource, type BuiltinFeatureAPI } from '../workbench/plugins/omnitermPluginSource'

/** `api`, asking before Web Access is switched off. */
export function confirmingWebAccess(api: BuiltinFeatureAPI): BuiltinFeatureAPI {
  return {
    ...api,
    setEnabled: async (id, enabled) => {
      if (id === WEB_ACCESS_FEATURE_ID && !enabled) {
        const agreed = await confirm({
          title: tx('Switch off Web Access?'),
          message: tx('This disconnects this browser. Only the desktop app can switch Web Access on again.'),
          ok: tx('Switch Off'),
          icon: 'warning',
        })
        if (!agreed) return
      }
      return api.setEnabled(id, enabled)
    },
  }
}

export function registerWebPluginSource(api: BuiltinFeatureAPI): () => void {
  let descriptions = new Map<string, string>()
  const listeners = new Set<() => void>()
  const Details = ({ id }: { id: string }) => {
    const description = useSyncExternalStore(
      (listener) => {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
      () => descriptions.get(id) ?? '',
    )
    return <p className="web-plugin-details">{description}</p>
  }
  const list = async () => {
    const plugins = await api.list()
    descriptions = new Map(plugins.map((plugin) => [plugin.id, plugin.description ?? '']))
    listeners.forEach((listener) => listener())
    return plugins
  }
  return registerOmniTermPluginSource(confirmingWebAccess({ ...api, list }), Details)
}

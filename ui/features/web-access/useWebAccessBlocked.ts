import { useTx } from '../../ide/platform/i18n'

import { useWebAccessStatus } from './useWebAccessStatus'

/**
 * Why Web Access cannot be switched on yet, for a switch outside its own window. Absent when it
 * can, and when that cannot be told: the server refuses by itself then.
 */
export function useWebAccessBlocked(): string | undefined {
  const tx = useTx()
  const { status } = useWebAccessStatus()
  return status && !status.configured && !status.enabled
    ? tx('Save a username and password under Configure before you switch this on.')
    : undefined
}

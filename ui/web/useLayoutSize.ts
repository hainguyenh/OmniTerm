/** Which of the three browser layouts fits the window, and whether it is driven by a finger. */
import { useSyncExternalStore } from 'react'

import { isWeb } from './webMode'

export type LayoutSize = 'phone' | 'tablet' | 'desktop'

export const TABLET_WIDTH = 700
export const DESKTOP_WIDTH = 1100

export const layoutSizeFor = (width: number): LayoutSize =>
  width < TABLET_WIDTH ? 'phone' : width < DESKTOP_WIDTH ? 'tablet' : 'desktop'

function onResize(listener: () => void): () => void {
  window.addEventListener('resize', listener)
  return () => window.removeEventListener('resize', listener)
}

export const useLayoutSize = (): LayoutSize => useSyncExternalStore(onResize, () => layoutSizeFor(window.innerWidth))

/** The app in a phone-sized browser, not a narrow desktop window. */
export const isPhoneBrowser = (): boolean => isWeb() && layoutSizeFor(window.innerWidth) === 'phone'
export const usePhoneBrowser = (): boolean => useSyncExternalStore(onResize, isPhoneBrowser)

const coarseQuery = () => window.matchMedia?.('(pointer: coarse)')

function onPointerChange(listener: () => void): () => void {
  const query = coarseQuery()
  query?.addEventListener('change', listener)
  return () => query?.removeEventListener('change', listener)
}

export const useCoarsePointer = (): boolean =>
  useSyncExternalStore(onPointerChange, () => coarseQuery()?.matches === true)

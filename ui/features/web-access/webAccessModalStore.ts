import { create } from 'zustand'

/** Whether the Web Access window is open. Its button, status item and links all open this one. */
export const useWebAccessModal = create<{ open: boolean }>(() => ({ open: false }))

export const openWebAccess = (): void => useWebAccessModal.setState({ open: true })

export const closeWebAccess = (): void => useWebAccessModal.setState({ open: false })

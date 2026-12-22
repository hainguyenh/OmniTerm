/** Tauri's event plugin, kept inside the page: `emit` never leaves this browser. */
import { diag } from '../diag'

export interface EventTargetSpec {
  kind?: string
  label?: string
}

interface Listener {
  event: string
  handler: number
  target?: EventTargetSpec
}

export interface EventHubOptions {
  run: (handler: number, data: unknown) => void
  release: (handler: number) => void
  /** Whether a label names this page; it has had `web-main` and every label the server gave it. */
  isOwnLabel: (label: string) => boolean
}

export function createEventHub({ run, release, isOwnLabel }: EventHubOptions) {
  const listeners = new Map<number, Listener>()
  let nextId = 1

  const deliver = (event: string, payload: unknown, wanted: (listener: Listener) => boolean = () => true) => {
    // A snapshot: a handler may listen or unlisten.
    for (const [id, listener] of [...listeners]) {
      if (listener.event !== event || !wanted(listener)) continue
      try {
        run(listener.handler, { event, id, payload })
      } catch (error) {
        diag.error(`[web] a listener of ${event} failed`, error)
      }
    }
  }

  return {
    listen(event: string, handler: number, target?: EventTargetSpec): number {
      const id = nextId++
      listeners.set(id, { event, handler, target })
      return id
    },
    unlisten(event: string, id: number): void {
      const listener = listeners.get(id)
      if (listener?.event !== event) return
      listeners.delete(id)
      release(listener.handler)
    },
    emit: (event: string, payload: unknown) => deliver(event, payload),
    emitTo(target: EventTargetSpec | undefined, event: string, payload: unknown): void {
      const to = target?.label
      deliver(event, payload, ({ target: listening }) => {
        const label = listening?.label
        if (to === undefined || label === undefined) return true
        return label === to || (isOwnLabel(label) && isOwnLabel(to))
      })
    },
  }
}

import { ChangeSet, Text } from '@codemirror/state'
import { describe, expect, it, vi } from 'vitest'

import { DocSync, type SyncTransport } from '../../ide/editor/core/sync/DocSync'
import { WebDisconnectedError } from '../webMode'

/** A document whose edits are sent at once, to a server that can go away. */
function document(text: string) {
  const server = { text, version: 1, up: true }
  const transport: SyncTransport = {
    edit: vi.fn(async (_base, changes) => {
      if (!server.up) throw new WebDisconnectedError('gone')
      server.text = ChangeSet.of(changes, server.text.length).apply(Text.of(server.text.split('\n'))).toString()
      return ++server.version
    }),
    snapshot: vi.fn(async () => {
      if (!server.up) throw new WebDisconnectedError('gone')
      return { text: server.text, version: server.version }
    }),
  }
  const onDiscarded = vi.fn()
  const sync = new DocSync(1, text, transport, { applyRemote: () => {}, onDiscarded }, (flush) => flush())
  const type = (at: number, insert: string) => sync.local(ChangeSet.of({ from: at, insert }, sync.localText.length))
  const rejoin = () => {
    server.up = true
    return sync.rejoin({ text: server.text, version: server.version })
  }
  return { server, transport, sync, type, rejoin, onDiscarded }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('unsaved edits across a lost connection', () => {
  it('keeps an edit whose request failed, and sends it after the reconnect', async () => {
    const doc = document('hello')
    doc.server.up = false
    doc.type(5, ' world')
    await settle()
    doc.type(11, '!')
    expect(doc.transport.snapshot).not.toHaveBeenCalled()
    expect(doc.sync.idle).toBe(false)

    expect(doc.rejoin()).toBe(false)
    await settle()
    expect(doc.server.text).toBe('hello world!')
    expect(doc.sync.idle).toBe(true)
    expect(doc.onDiscarded).not.toHaveBeenCalled()
  })

  it('does not apply an edit twice when only the answer was lost', async () => {
    const doc = document('hello')
    doc.server.up = false
    doc.type(5, '!')
    await settle()
    doc.server.text = 'hello!'
    doc.server.version = 2
    doc.rejoin()
    await settle()
    expect(doc.server.text).toBe('hello!')
    expect(doc.sync.localText.toString()).toBe('hello!')
  })

  it('puts its edits on top of what others changed meanwhile, and says so', async () => {
    const doc = document('one\ntwo')
    doc.sync.suspend()
    doc.type(0, '> ')
    doc.server.text = 'one\ntwo\nthree'
    doc.server.version = 4
    expect(doc.rejoin()).toBe(true)
    await settle()
    expect(doc.server.text).toBe('> one\ntwo\nthree')
    expect(doc.sync.localText.toString()).toBe('> one\ntwo\nthree')
  })
})

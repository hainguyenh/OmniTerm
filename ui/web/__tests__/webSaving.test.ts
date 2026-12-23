/**
 * @vitest-environment jsdom
 */
import { ChangeSet } from '@codemirror/state'
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createMemoryBackend } from '../../ide/editor/core/backend'
import { DocumentManager, type DocModel } from '../../ide/editor/core/model/document'
import { IpcError } from '../../ide/platform/ipc'
import { useProject } from '../../ide/platform/project'
import { provideNotificationService, useEditorBanners } from '../../ide/workbench/contributions'
import { WebDisconnectedError } from '../webMode'
import { installWebSaving, useSaveRefusals } from '../webSaving'
import { asBrowser } from './asBrowser'

const PATH = '/work/app/notes.txt'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), manager: null as unknown }))

vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  invoke: mocks.invoke,
}))
vi.mock('../../ide/editor/core/controller', () => ({
  editorController: () => ({ manager: mocks.manager }),
}))

let autoSave = true
let leave: () => void
let uninstall: () => void
const save = vi.fn()
const notify = vi.fn()
let manager: DocumentManager
let model: DocModel

const type = (text: string) => {
  model.sync.local(ChangeSet.of({ from: 0, insert: text }, model.sync.localText.length))
  model.setMeta({ dirty: true })
}

const banner = () =>
  renderHook(() => useEditorBanners.getState().banners.get('web.saving')!.useBanner(PATH)).result.current

const press = async (label: string) => {
  banner()!.actions!.find((action) => action.label === label)!.run()
  await new Promise((resolve) => setTimeout(resolve, 20))
}

const refuse = () => save.mockRejectedValue(new IpcError({ kind: 'outOfSync', message: 'changed' }))

beforeEach(async () => {
  autoSave = true
  leave = asBrowser(['doc_reload', 'doc_overwrite', 'doc_save'])
  save.mockReset().mockResolvedValue(undefined)
  notify.mockReset()
  mocks.invoke.mockReset().mockResolvedValue(null)
  const backend = { ...createMemoryBackend({ [PATH]: 'mine', '/work/app/other.txt': 'other' }), save }
  const settings = () => ({ files: { autoSave } }) as never
  useProject.setState({ settings: settings() })
  manager = new DocumentManager(backend, { settings, notify }, (flush) => flush())
  mocks.manager = manager
  uninstall = installWebSaving()
  model = await manager.acquire(PATH)
})

afterEach(() => {
  cleanup()
  uninstall()
  leave()
})

describe('a save the server refuses', () => {
  it('asks the user when auto-save hits it, and leaves the file alone until answered', async () => {
    refuse()
    type('edited ')
    await manager.saveAll('auto')
    await manager.saveAll('auto')
    expect(save).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledTimes(1)
    expect(model.getMeta().dirty).toBe(true)
    expect(banner()).toMatchObject({ level: 'warning' })
    expect(banner()!.actions!.map((action) => action.label)).toEqual([
      'Load Disk Version',
      'Overwrite Disk Version',
    ])
  })

  it('names the file when the user saves themselves', async () => {
    refuse()
    type('edited ')
    await expect(model.save('explicit')).rejects.toThrow(`${PATH} changed on disk`)
  })

  it('replaces the notice of the last try, and takes it down with the choice', async () => {
    const remove = vi.fn()
    provideNotificationService({ notify: vi.fn(), remove })
    refuse()
    type('edited ')
    await expect(manager.saveAll('explicit')).rejects.toThrow('changed on disk')
    await expect(manager.saveAll('explicit')).rejects.toThrow('changed on disk')
    const keys = notify.mock.calls.map(([notice]) => (notice as { key?: string }).key)
    expect(keys).toHaveLength(2)
    expect(new Set(keys).size).toBe(1)
    expect(keys[0]).toContain(PATH)
    await press('Overwrite Disk Version')
    expect(remove).toHaveBeenCalledWith(keys[0])
  })

  it('passes other failures on unchanged', async () => {
    save.mockRejectedValue(new IpcError({ kind: 'io', message: 'disk full' }))
    type('edited ')
    await expect(model.save('explicit')).rejects.toThrow('disk full')
    expect(useSaveRefusals.getState().paths.size).toBe(0)
  })

  it('loads the disk version when asked, without writing the file', async () => {
    refuse()
    type('edited ')
    await manager.saveAll('auto')
    mocks.invoke.mockResolvedValue({ text: 'theirs', version: 9 })
    await press('Load Disk Version')
    expect(mocks.invoke.mock.calls).toEqual([['doc_reload', { doc: model.doc }]])
    expect(model.sync.localText.toString()).toBe('theirs')
    expect(model.getMeta().dirty).toBe(false)
    expect(banner()).toBeNull()
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('overwrites only when asked', async () => {
    refuse()
    type('edited ')
    await manager.saveAll('auto')
    expect(mocks.invoke).not.toHaveBeenCalled()
    await press('Overwrite Disk Version')
    expect(mocks.invoke.mock.calls).toEqual([['doc_overwrite', { doc: model.doc }]])
    expect(model.sync.localText.toString()).toBe('edited mine')
    expect(model.getMeta().dirty).toBe(false)
    expect(banner()).toBeNull()
  })

  it('takes its notification down once the user has chosen', async () => {
    const remove = vi.fn()
    provideNotificationService({ notify: vi.fn(), remove })
    refuse()
    type('edited ')
    await manager.saveAll('auto')
    const { key } = notify.mock.calls[0]![0] as { key?: string }
    expect(key).toContain(PATH)
    expect(remove).not.toHaveBeenCalled()
    mocks.invoke.mockResolvedValue({ text: 'theirs', version: 9 })
    await press('Load Disk Version')
    expect(remove).toHaveBeenCalledWith(key)
  })

  it('keeps asking when the answer could not be carried out', async () => {
    refuse()
    type('edited ')
    await manager.saveAll('auto')
    mocks.invoke.mockRejectedValue({ kind: 'forbidden', message: 'no' })
    await press('Overwrite Disk Version')
    expect(model.getMeta().dirty).toBe(true)
    expect(banner()).not.toBeNull()
    expect(notify).toHaveBeenLastCalledWith(expect.objectContaining({ level: 'error', body: 'no' }))
  })

  it('keeps the document when its tab is closed before the user answered', async () => {
    refuse()
    type('edited ')
    manager.release(model)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(manager.get(PATH)).toBe(model)
  })
})

describe('reopening documents after a reconnect', () => {
  it('waits for the next one when the connection drops again', async () => {
    const other = '/work/app/other.txt'
    await manager.acquire(other)
    type('edited ')
    manager.suspend()
    const open = vi.spyOn(manager.backend, 'open').mockRejectedValue(new WebDisconnectedError('gone'))
    await manager.rejoin()
    expect(open).toHaveBeenCalledTimes(1)
    expect(notify).not.toHaveBeenCalled()
    expect(model.sync.localText.toString()).toBe('edited mine')

    open.mockRestore()
    await manager.rejoin()
    await model.sync.whenIdle()
    expect((await manager.backend.snapshot(model.doc)).text).toBe('edited mine')
  })
})

describe('saving without auto-save', () => {
  it('offers Save to a finger, which has no Ctrl+S', async () => {
    autoSave = false
    useProject.setState({ settings: { files: { autoSave: false } } as never })
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }),
    })
    type('edited ')
    await press('Save')
    expect(save).toHaveBeenCalledWith(model.doc)
    expect(model.getMeta().dirty).toBe(false)
  })
})

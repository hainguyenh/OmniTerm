/**
 * Saving from a browser. The server refuses a save when the file changed under the buffer; the
 * user then chooses, above the editor, which version to keep. Nothing is overwritten unasked.
 */
import { invoke } from '@tauri-apps/api/core'
import { create } from 'zustand'

import { _emitEditorEvent } from '../ide/editor/api'
import { editorController } from '../ide/editor/core/controller'
import { SaveRefusedError, useDocMeta, type DocModel, type SaveGuard } from '../ide/editor/core/model/document'
import { tx } from '../ide/platform/i18n'
import type { DocumentInfo } from '../ide/platform/ipc'
import { useProject } from '../ide/platform/project'
import { notifications, registerEditorBanner, type EditorBanner } from '../ide/workbench/contributions'
import { useCoarsePointer } from './useLayoutSize'
import { webSupports } from './webMode'
import { errorText } from './webTerminals'

export const useSaveRefusals = create<{ paths: ReadonlySet<string> }>(() => ({ paths: new Set<string>() }))

const noticeKey = (path: string): string => `web.saving:${path}`

function mark(path: string, refused: boolean): void {
  // Answered: the notice about it must not stay over the screen, still asking.
  if (!refused) notifications().remove?.(noticeKey(path))
  useSaveRefusals.setState(({ paths }) => {
    const next = new Set(paths)
    if (refused) next.add(path)
    else next.delete(path)
    return { paths: next }
  })
}

/** For another project: its paths mean something else. */
export function forgetSaveRefusals(): void {
  for (const path of useSaveRefusals.getState().paths) mark(path, false)
}

const guard: SaveGuard = {
  holds: (model) => useSaveRefusals.getState().paths.has(model.path) && model.getMeta().dirty,
  refused: (model, reason, error) => {
    if ((error as { kind?: unknown } | null)?.kind !== 'outOfSync') return null
    const message = tx`${model.path} changed on disk. Choose which version to keep above the editor.`
    const asked = useSaveRefusals.getState().paths.has(model.path)
    mark(model.path, true)
    // An explicit save reports its own failure.
    if (reason === 'auto' && !asked) {
      model.manager.notify({ level: 'warning', title: tx('Check this file'), body: message, key: noticeKey(model.path) })
    }
    return new SaveRefusedError(message, noticeKey(model.path))
  },
}

const failed = (model: DocModel) => (error: unknown) =>
  model.manager.notify({
    level: 'error',
    title: tx('Could not save'),
    body: errorText(error),
    ...(error instanceof SaveRefusedError && { key: error.noticeKey }),
  })

async function settle(model: DocModel, command: 'doc_reload' | 'doc_overwrite'): Promise<void> {
  // The server must have every keystroke before its buffer is written or replaced.
  await model.sync.whenIdle()
  const onDisk = await invoke<DocumentInfo | null>(command, { doc: model.doc })
  if (command === 'doc_reload' && onDisk) model.sync.rejoin(onDisk)
  model.modified.clear()
  model.setMeta({ dirty: !model.sync.idle })
  mark(model.path, false)
  if (command === 'doc_overwrite') _emitEditorEvent({ type: 'docSaved', doc: model.doc, path: model.path })
}

function choose(path: string, command: 'doc_reload' | 'doc_overwrite'): void {
  const model = editorController().manager.get(path)
  if (model) void settle(model, command).catch(failed(model))
}

function useSaveBanner(path: string): EditorBanner | null {
  const refused = useSaveRefusals((state) => state.paths.has(path))
  const dirty = useDocMeta((meta) => !!meta[path]?.dirty)
  const manual = useProject((state) => state.settings?.files?.autoSave === false)
  const coarse = useCoarsePointer()
  if (!dirty) return null
  if (refused) {
    if (!webSupports('doc_reload') || !webSupports('doc_overwrite')) {
      return { level: 'warning', text: 'This file changed on disk. Settle it on the desktop.' }
    }
    return {
      level: 'warning',
      text: 'This file changed on disk. Your edits are not saved.',
      actions: [
        { label: 'Load Disk Version', run: () => choose(path, 'doc_reload') },
        { label: 'Overwrite Disk Version', run: () => choose(path, 'doc_overwrite') },
      ],
    }
  }
  // Without auto-save a finger has no Ctrl+S.
  if (!manual || !coarse) return null
  const save = () => {
    const model = editorController().manager.get(path)
    if (model) void model.save('explicit').catch(failed(model))
  }
  return { text: 'Unsaved changes.', actions: [{ label: 'Save', run: save }] }
}

export function installWebSaving(): () => void {
  const { manager } = editorController()
  manager.saveGuard = guard
  const removeBanner = registerEditorBanner({ id: 'web.saving', order: -20, useBanner: useSaveBanner })
  // Saved or reloaded elsewhere: there is nothing left to ask.
  const stopWatching = useDocMeta.subscribe((meta) => {
    for (const path of useSaveRefusals.getState().paths) {
      if (meta[path] && !meta[path].dirty) mark(path, false)
    }
  })
  return () => {
    stopWatching()
    removeBanner()
    manager.saveGuard = null
    forgetSaveRefusals()
  }
}

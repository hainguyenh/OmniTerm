// @vitest-environment jsdom
import { convertFileSrc, invoke, isTauri } from '@tauri-apps/api/core'
import { emit, emitTo, listen, once } from '@tauri-apps/api/event'
import {
  basename,
  dirname,
  extname,
  homeDir,
  isAbsolute,
  join,
  normalize,
  resolve,
  sep,
} from '@tauri-apps/api/path'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { getAllWindows, getCurrentWindow } from '@tauri-apps/api/window'
import { readImage, readText, writeText } from '@tauri-apps/plugin-clipboard-manager'
import { open, save } from '@tauri-apps/plugin-dialog'
import { openPath, openUrl } from '@tauri-apps/plugin-opener'
import { platform } from '@tauri-apps/plugin-os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { startWeb } from './harness'

let web: ReturnType<typeof startWeb>

beforeEach(() => {
  web = startWeb()
})

afterEach(() => {
  web.stop()
  Reflect.deleteProperty(navigator, 'clipboard')
  Reflect.deleteProperty(document, 'execCommand')
})

const setClipboard = (clipboard: unknown) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard })

describe('events', () => {
  it('delivers server events to listeners as { event, id, payload } until unlisten', async () => {
    web.socket().hello()
    const seen: unknown[] = []
    const off = await listen('ide://event', (event) => seen.push(event))
    web.socket().receive({ t: 'event', name: 'ide://event', payload: { type: 'x' } })
    expect(seen).toEqual([{ event: 'ide://event', id: expect.any(Number), payload: { type: 'x' } }])
    await off()
    web.socket().receive({ t: 'event', name: 'ide://event', payload: 2 })
    expect(seen).toHaveLength(1)
  })

  it('reaches a window-scoped listener registered before hello', async () => {
    const seen: unknown[] = []
    await getCurrentWebviewWindow().listen('ide://event', ({ payload }) => seen.push(payload))
    web.socket().hello('web-main-3')
    web.socket().receive({ t: 'event', name: 'ide://event', payload: 1 })
    await emitTo(getCurrentWindow().label, 'ide://event', 2)
    expect(seen).toEqual([1, 2])
  })

  it('keeps emit and emitTo inside this page', async () => {
    web.socket().hello()
    const seen: unknown[] = []
    await once('local', ({ payload }) => seen.push(payload))
    await getCurrentWindow().listen('mine', ({ payload }) => seen.push(payload))
    await emit('local', 'a')
    await emit('local', 'b')
    await emitTo('main', 'mine', 'for the desktop')
    expect(seen).toEqual(['a'])
    expect(web.socket().invokes()).toEqual([])
  })
})

describe('window and os', () => {
  it('has a label before hello and the real one after', async () => {
    expect(getCurrentWindow().label).toBe('web-main')
    web.socket().hello('web-main-7')
    expect(getCurrentWindow().label).toBe('web-main-7')
    expect((await getAllWindows()).map((item) => item.label)).toEqual(['web-main-7'])
  })

  it('answers window commands locally', async () => {
    const current = getCurrentWindow()
    await current.setTitle('A project')
    await current.minimize()
    await current.setFullscreen(true)
    expect(document.title).toBe('A project')
    await expect(current.title()).resolves.toBe('A project')
    await expect(current.isMaximized()).resolves.toBe(false)
    await expect(current.isFullscreen()).resolves.toBe(false)
    await expect(current.innerSize()).resolves.toMatchObject({ width: window.innerWidth, height: window.innerHeight })
    await expect(invoke('minimize_window')).resolves.toBeNull()
    await expect(invoke('is_maximized')).resolves.toBe(false)
    await invoke('set_webview_zoom', { factor: 1.25 })
    expect(document.body.style.zoom).toBe('1.25')
    expect(web.socket().invokes()).toEqual([])
  })

  it('reports the server os after hello, and a browser guess before', () => {
    expect(['windows', 'macos', 'linux']).toContain(platform())
    web.socket().hello('web-main-1', [], 'windows')
    expect(platform()).toBe('windows')
    expect(sep()).toBe('\\')
  })

  it('joins paths with the server separator and has no home directory', async () => {
    web.socket().hello('web-main-1', [], 'linux')
    await expect(join('/a', 'b', '../c')).resolves.toBe('/a/c')
    await expect(homeDir()).rejects.toThrow('browser')
  })

  it('answers the path helpers for the server system', async () => {
    web.socket().hello('web-main-1', [], 'windows')
    await expect(join('C:\\work', 'a/b', '..', 'c.txt')).resolves.toBe('C:\\work\\a\\c.txt')
    await expect(resolve('C:\\x', 'D:\\y', 'z')).resolves.toBe('D:\\y\\z')
    await expect(normalize('a/./../../b')).resolves.toBe('..\\b')
    await expect(dirname('C:\\work\\c.txt')).resolves.toBe('C:\\work')
    await expect(dirname('c.txt')).resolves.toBe('.')
    await expect(basename('C:\\work\\c.txt', '.txt')).resolves.toBe('c')
    await expect(extname('C:\\work\\c.txt')).resolves.toBe('txt')
    await expect(extname('.profile')).rejects.toThrow('extension')
    await expect(isAbsolute('C:\\work')).resolves.toBe(true)
    await expect(isAbsolute('work')).resolves.toBe(false)
  })

  it('looks like Tauri to the IDE but not to code that needs a native shell', () => {
    expect('__TAURI_INTERNALS__' in window).toBe(true)
    expect(isTauri()).toBe(false)
    expect(convertFileSrc('C:\\x.png')).toBe('about:blank')
  })

  it('refuses a plugin command the server does not offer, and forwards one it does', async () => {
    web.socket().hello('web-main-1', ['plugin:extra|run'])
    await expect(invoke('plugin:updater|check')).rejects.toThrow('browser')
    void invoke('plugin:extra|run').catch(() => {})
    expect(web.socket().invokes().map((item) => item.cmd)).toEqual(['plugin:extra|run'])
  })
})

describe('clipboard', () => {
  it('uses navigator.clipboard when the page has it', async () => {
    const clipboard = { writeText: vi.fn(async () => {}), readText: vi.fn(async () => 'from browser') }
    setClipboard(clipboard)
    await writeText('hello')
    expect(clipboard.writeText).toHaveBeenCalledWith('hello')
    await expect(readText()).resolves.toBe('from browser')
  })

  it('copies through a hidden textarea over plain HTTP and keeps the focus', async () => {
    const input = document.body.appendChild(document.createElement('input'))
    input.focus()
    let copied = ''
    Object.defineProperty(document, 'execCommand', {
      configurable: true,
      value: () => {
        copied = (document.activeElement as HTMLTextAreaElement).value
        return true
      },
    })
    await writeText('plain')
    expect(copied).toBe('plain')
    expect(document.querySelector('textarea')).toBeNull()
    expect(document.activeElement).toBe(input)
    input.remove()
  })

  it('says why it cannot copy, read or read images', async () => {
    Object.defineProperty(document, 'execCommand', { configurable: true, value: () => false })
    await expect(writeText('x')).rejects.toThrow('HTTPS')
    await expect(readText()).rejects.toThrow('HTTPS')
    await expect(readImage()).rejects.toThrow('browser')
  })
})

describe('opener and pickers', () => {
  it('opens web and mail links in a new tab', async () => {
    await openUrl('https://example.com/a')
    expect(web.open).toHaveBeenCalledWith('https://example.com/a', '_blank', 'noopener,noreferrer')
  })

  it('does not run script or file links', async () => {
    await expect(openUrl('javascript:alert(1)')).rejects.toThrow('browser')
    await expect(openUrl('file:///etc/passwd')).rejects.toThrow('browser')
    await expect(openPath('/tmp/x')).rejects.toThrow('browser')
    expect(web.open).not.toHaveBeenCalled()
  })

  it('rejects file and folder pickers', async () => {
    await expect(open({ directory: true })).rejects.toThrow('not available in the browser')
    await expect(save()).rejects.toThrow('not available in the browser')
  })
})

describe('terminal input', () => {
  it('sends a large paste as several messages the server takes, in order', async () => {
    web.socket().hello('web-main-1', ['send_session_input'])
    const data = 'x'.repeat(600 * 1024)
    const sending = invoke('send_session_input', { id: 's', data })
    await vi.waitFor(() => expect(web.socket().invokes()).toHaveLength(2))
    const sent = web.socket().invokes()
    expect(sent.map((message) => (message.args as { data: string }).data).join('')).toBe(data)
    for (const message of sent) web.socket().receive({ t: 'result', id: message.id, ok: null })
    await expect(sending).resolves.toBeNull()
  })
})


// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'

import { localTerminalPath, openTerminalHere } from '../terminalFolder'

it.each([null, '', '../local', 'C:folder', '//host/share', '\\\\?\\C:\\repo', 'ssh://host/path', 'file:///tmp', '/root/../other', '/project/./folder', '/tmp/\ncmd', 'D:/a:file'])(
  'does not dispatch a terminal request for %s', path => {
    const start = vi.fn()
    window.addEventListener('omniterm:new-session', start)
    try {
      expect(openTerminalHere(path)).toBe(false)
      expect(start).not.toHaveBeenCalled()
    } finally {
      window.removeEventListener('omniterm:new-session', start)
    }
  },
)

it('preserves absolute local paths and treats punctuation as directory data', () => {
  expect(localTerminalPath('/')).toBe('/')
  expect(localTerminalPath('D:/')).toBe('D:/')
  expect(localTerminalPath('C:\\src\\my work')).toBe('C:/src/my work')
  expect(localTerminalPath('/home/my project & notes')).toBe('/home/my project & notes')
})

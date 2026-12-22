/** @vitest-environment jsdom */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ notify: vi.fn(), listen: vi.fn(), unlisten: vi.fn(), windowLabel: 'main' }))
vi.mock('@tauri-apps/api/event', () => ({ listen: mocks.listen }))
vi.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({ label: mocks.windowLabel }) }))
vi.mock('../../../ide/workbench/contributions', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../ide/workbench/contributions')>()),
  notifications: () => ({ notify: mocks.notify }),
}))

const load = async () => {
  vi.resetModules()
  return import('../signInLocked')
}
const lock = { address: '192.0.2.7', seconds: 120 }

beforeEach(() => {
  mocks.windowLabel = 'main'
  mocks.notify.mockClear()
  mocks.unlisten.mockClear()
  mocks.listen.mockReset().mockResolvedValue(mocks.unlisten)
})

describe('a locked sign-in', () => {
  it('names the address and the time, at most once a minute', async () => {
    const { notifySignInLocked } = await load()
    notifySignInLocked(lock, 0)
    expect(mocks.notify).toHaveBeenCalledWith({
      level: 'warning',
      title: 'Web Access sign-in locked',
      body: 'Too many wrong passwords from 192.0.2.7. Locked for 2 min.',
    })
    notifySignInLocked(lock, 59_999)
    expect(mocks.notify).toHaveBeenCalledTimes(1)
    notifySignInLocked(lock, 60_000)
    expect(mocks.notify).toHaveBeenCalledTimes(2)
  })

  it.each([null, 'x', {}, { address: 1, seconds: 60 }, { address: 'a', seconds: Number.NaN }])(
    'ignores the payload %j',
    async (payload) => {
      const { notifySignInLocked } = await load()
      notifySignInLocked(payload, 0)
      expect(mocks.notify).not.toHaveBeenCalled()
    },
  )

  it('is listened for in the main window until disposed', async () => {
    const { listenForLockedSignIns } = await load()
    const stop = listenForLockedSignIns()
    expect(mocks.listen).toHaveBeenCalledWith('omniterm://web-access-locked', expect.any(Function))
    stop()
    await vi.waitFor(() => expect(mocks.unlisten).toHaveBeenCalled())
    mocks.listen.mockClear()
    mocks.windowLabel = 'editor-2'
    listenForLockedSignIns()()
    expect(mocks.listen).not.toHaveBeenCalled()
  })
})

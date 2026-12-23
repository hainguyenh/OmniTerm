import { useIconRowHeight } from '../ide/ui/iconAppearance'

export const TOUCH_ROW_HEIGHT = 40

/**
 * Trees are virtualised, so CSS cannot make their rows finger sized: the height itself is raised,
 * and raised again whenever an icon theme sets its own.
 */
export function installTouchRows(): () => void {
  const raise = () => {
    if ((useIconRowHeight.getState() ?? 0) < TOUCH_ROW_HEIGHT) {
      useIconRowHeight.setState(TOUCH_ROW_HEIGHT, true)
    }
  }
  raise()
  return useIconRowHeight.subscribe(raise)
}

/**
 * The first import of main.tsx. In a page served by Web Access it puts the stand-in for Tauri in
 * place before any other module looks for it; in the desktop app it does nothing.
 */
import { installWebMode } from './internals'
import { isWeb } from './webMode'

if (isWeb()) installWebMode()

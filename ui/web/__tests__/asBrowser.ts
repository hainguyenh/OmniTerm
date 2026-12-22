/** Marks the page as served by Web Access, with the commands the server allows. */
import { webConnection } from '../webMode'

export function asBrowser(commands: string[] = []): () => void {
  const meta = document.createElement('meta')
  meta.name = 'omniterm-web'
  document.head.appendChild(meta)
  webConnection.setState({ state: 'open', label: 'web-main-1', commands })
  return () => {
    meta.remove()
    webConnection.setState({ state: 'connecting', label: 'web-main', commands: [] })
  }
}

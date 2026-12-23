/** The project tree with search; a file opened from it shows on the Work screen. */
import type { MouseEvent } from 'react'

import { ProjectView } from '../ide/features/project-tree/ProjectView'
import { collapseAll, expandAll } from '../ide/features/project-tree/store'
import { openLocation } from '../ide/features/search/common/open'
import { useTx } from '../ide/platform/i18n'
import { useProject } from '../ide/platform/project'
import { IconButton, SearchField } from '../ide/ui'
import { useLayoutSize } from './useLayoutSize'
import { searchable, useSearchField, useWebSearch, type SearchMode, type SearchRow } from './webSearch'
import { showScreen } from './webState'

const MODES: { id: SearchMode; label: string }[] = [
  { id: 'files', label: 'File Name' },
  { id: 'text', label: 'Text' },
]

function ResultRow({ row, open }: { row: SearchRow; open: () => void }) {
  const { match, relPath } = row
  const name = relPath.split('/').at(-1)
  return (
    <li>
      <button type="button" className="web-row" onClick={open}>
        <span className="web-row-text">
          <span className="web-row-title">
            {match ? (
              <>
                {match.text.slice(0, match.from).trimStart()}
                <mark>{match.text.slice(match.from, match.to)}</mark>
                {match.text.slice(match.to)}
              </>
            ) : name}
          </span>
          <span className="web-row-detail">{match ? `${relPath}:${match.line + 1}` : relPath}</span>
        </span>
      </button>
    </li>
  )
}

export function WebFiles() {
  const tx = useTx()
  const root = useProject((state) => state.project?.root)
  const phone = useLayoutSize() === 'phone'
  const { query, mode } = useSearchField()
  const { rows, searching, problem } = useWebSearch(query, mode)
  // On a phone the editor is another screen: tapping a file (not a folder) takes the user there.
  const follow = (event: MouseEvent) => {
    const row = (event.target as Element).closest('[role="treeitem"]')
    if (phone && row && !row.hasAttribute('aria-expanded')) showScreen('work')
  }
  if (!root) return <p className="web-empty">{tx('No project is open on the desktop.')}</p>

  const open = ({ path, match }: SearchRow) => {
    void openLocation(path, match && { line: match.line, col: match.col })
    if (phone) showScreen('work')
  }
  const results = searchable(query, mode)
  const dock = (
    <div className="web-dock">
      <SearchField
        value={query}
        onChange={(text) => useSearchField.setState({ query: text })}
        placeholder={mode === 'text' ? 'Find text in files' : 'Find a file'}
        aria-label="Search"
      />
      <div className="web-actions">
        <div className="web-choice" role="group" aria-label={tx('Search in')}>
          {MODES.map(({ id, label }) => (
            <button key={id} type="button" aria-pressed={mode === id} onClick={() => useSearchField.setState({ mode: id })}>
              {tx(label)}
            </button>
          ))}
        </div>
        <span className="web-spacer" />
        <IconButton icon="expand-all" title="Expand All" disabled={results} onClick={() => void expandAll()} />
        <IconButton icon="collapse-all" title="Collapse All" disabled={results} onClick={collapseAll} />
      </div>
    </div>
  )
  return (
    <div className="web-files">
      {!phone && dock}
      {results ? (
        <div className="web-scroll">
          {problem && <p role="alert">{problem}</p>}
          <ul aria-label={tx('Search results')}>
            {rows.map((row) => <ResultRow key={row.key} row={row} open={() => open(row)} />)}
          </ul>
          {rows.length === 0 && !problem && (
            <p className="web-empty" role="status">{searching ? tx('Searching…') : tx('No results')}</p>
          )}
        </div>
      ) : (
        <div className="web-tree" onClick={follow}>
          <ProjectView />
        </div>
      )}
      {phone && dock}
    </div>
  )
}

/** Finding files by name and text in files, for the Files screen. */
import { useEffect, useState } from 'react'
import { create } from 'zustand'

import { call, commands, isCancelled, nextRequestId } from '../ide/platform/ipc'
import { useProject } from '../ide/platform/project'
import { streamSearch } from '../ide/platform/textSearch'
import { errorText } from './webTerminals'

export type SearchMode = 'files' | 'text'

/** Kept outside the screen: a phone leaves it to show a result and comes back for the next. */
export const useSearchField = create<{ query: string; mode: SearchMode }>(() => ({ query: '', mode: 'files' }))

useProject.subscribe((now, before) => {
  if (now.project?.root !== before.project?.root) useSearchField.setState({ query: '' })
})

export interface SearchRow {
  key: string
  path: string
  relPath: string
  /** The line found in the file; absent when the file itself was looked for. */
  match?: { line: number; col: number; text: string; from: number; to: number }
}

export interface SearchState {
  rows: SearchRow[]
  searching: boolean
  problem: string | null
}

const PAUSE_MS = 250
const MAX_FILES = 100
const MAX_MATCHES = 300
const IDLE: SearchState = { rows: [], searching: false, problem: null }

/** What the field holds, once it is long enough to look for. */
export function searchable(query: string, mode: SearchMode): boolean {
  return query.trim().length >= (mode === 'text' ? 2 : 1)
}

async function findText(pattern: string, request: number, add: (rows: SearchRow[]) => void): Promise<void> {
  await streamSearch(
    request,
    {
      pattern, isRegex: false, caseSensitive: false, wholeWord: false,
      include: [], exclude: [], scope: { kind: 'project' }, maxMatches: MAX_MATCHES,
    },
    ({ path, relPath, matches }) =>
      add(matches.map(({ line, text, ranges, textOffset }) => {
        const [from, to] = ranges[0] ?? [0, 0]
        return { key: `${path}:${line}`, path, relPath, match: { line, col: textOffset + from, text, from, to } }
      })),
  )
}

export function useWebSearch(query: string, mode: SearchMode): SearchState {
  const [state, setState] = useState<SearchState>(IDLE)
  const wanted = searchable(query, mode)
  useEffect(() => {
    if (!wanted) {
      setState(IDLE)
      return
    }
    let current = true
    const request = nextRequestId()
    const add = (rows: SearchRow[]) => {
      if (current) setState((before) => ({ ...before, rows: [...before.rows, ...rows] }))
    }
    setState({ rows: [], searching: true, problem: null })
    const run = async () => {
      let problem: string | null = null
      try {
        if (mode === 'text') await findText(query, request, add)
        else {
          const found = await call(commands.findFiles(query.trim(), MAX_FILES))
          add(found.map(({ path, relPath }) => ({ key: path, path, relPath })))
        }
      } catch (error) {
        if (!isCancelled(error)) problem = errorText(error)
      }
      if (current) setState((before) => ({ ...before, searching: false, problem }))
    }
    const timer = setTimeout(() => void run(), PAUSE_MS)
    return () => {
      current = false
      clearTimeout(timer)
      if (mode === 'text') void commands.cancelRequest(request)
    }
  }, [query, mode, wanted])
  return state
}

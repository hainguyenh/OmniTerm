/** The project's Git: what changed, committing it, and the latest commits. A file opens as a diff. */
import { useEffect, useState } from 'react'

import { effectiveKind } from '../ide/features/vcs/model'
import { useTx } from '../ide/platform/i18n'
import { call, commands, onIdeEvent, type ChangedFile, type FileStatus } from '../ide/platform/ipc'
import { useProject } from '../ide/platform/project'
import { Icon, Select } from '../ide/ui'
import { useLayoutSize } from './useLayoutSize'
import {
  changeDiff, changesOf, chooseRepository, commitDiff, commitTicked, currentRoot, pick, refreshGit, showDiff, ticked,
  useWebGit, type Commit,
} from './gitStore'
import { showScreen, useWebState } from './webState'
import { errorText } from './webTerminals'

const REFRESH_MS = 400
type Tab = 'changes' | 'history'

const KIND_TEXT: Record<string, string> = {
  added: 'Added', modified: 'Modified', deleted: 'Deleted', renamed: 'Renamed', untracked: 'New', conflicted: 'Conflict',
}

/** Reads again after a change on disk or in the repository, and after a reconnect. */
function useGitRefresh(): void {
  const generation = useWebState((state) => state.generation)
  const project = useProject((state) => state.project?.root)
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const later = () => {
      clearTimeout(timer)
      timer = setTimeout(() => void refreshGit(), REFRESH_MS)
    }
    void refreshGit()
    const offs = [onIdeEvent('vcsChanged', later), onIdeEvent('fsChanged', later)]
    return () => {
      clearTimeout(timer)
      offs.forEach((off) => off())
    }
  }, [generation, project])
}

function FileButton(props: { path: string; kind: string; open: () => void }) {
  const tx = useTx()
  const cut = props.path.lastIndexOf('/')
  return (
    <button type="button" className="web-row" onClick={props.open}>
      <span className="web-row-text">
        <span className="web-row-title">{props.path.slice(cut + 1)}</span>
        {cut > 0 && <span className="web-row-detail">{props.path.slice(0, cut)}</span>}
      </span>
      <span className="web-status" data-kind={props.kind}>{tx(KIND_TEXT[props.kind] ?? props.kind)}</span>
    </button>
  )
}

function Changes({ files, open }: { files: FileStatus[]; open: (file: FileStatus) => void }) {
  const tx = useTx()
  const picks = useWebGit((state) => state.picks)
  const loaded = useWebGit((state) => state.loaded)
  if (files.length === 0) return loaded ? <p className="web-empty">{tx('Nothing has changed since the last commit.')}</p> : null
  const all = files.every((file) => ticked(file, picks))
  return (
    <>
      <label className="web-check">
        <input type="checkbox" checked={all} onChange={() => pick(files, !all)} />
        <span>{tx('Select All')}</span>
      </label>
      <ul aria-label={tx('Changes')}>
        {files.map((file) => (
          <li key={file.path} className="web-change">
            <label>
              <input
                type="checkbox"
                aria-label={file.relPath}
                checked={ticked(file, picks)}
                onChange={(event) => pick([file], event.target.checked)}
              />
            </label>
            <FileButton path={file.relPath} kind={effectiveKind(file) ?? 'modified'} open={() => open(file)} />
          </li>
        ))}
      </ul>
    </>
  )
}

function CommitRow({ root, commit, open }: { root: string; commit: Commit; open: (file: ChangedFile) => void }) {
  const [files, setFiles] = useState<ChangedFile[] | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [shown, setShown] = useState(false)
  const toggle = () => {
    setShown(!shown)
    if (shown || files) return
    setProblem(null)
    call(commands.vcsCommitFiles(root, commit.id)).then(setFiles, (error: unknown) => setProblem(errorText(error)))
  }
  const date = commit.timeMs === null ? '' : new Date(commit.timeMs).toLocaleDateString()
  return (
    <li>
      <button type="button" className="web-row" aria-expanded={shown} onClick={toggle}>
        <Icon name={shown ? 'chevron-down' : 'chevron-right'} size={14} />
        <span className="web-row-text">
          <span className="web-row-title">{commit.summary}</span>
          <span className="web-row-detail">{[commit.shortId, commit.author, date].filter(Boolean).join(' · ')}</span>
        </span>
      </button>
      {shown && problem && <p role="alert">{problem}</p>}
      {shown && files && (
        <ul className="web-commit-files">
          {files.map((file) => (
            <li key={file.path}>
              <FileButton path={file.path} kind={file.kind} open={() => open(file)} />
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

function CommitForm({ count }: { count: number }) {
  const tx = useTx()
  const message = useWebGit((state) => state.message)
  const committing = useWebGit((state) => state.committing)
  return (
    <form
      className="web-commit"
      onSubmit={(event) => {
        event.preventDefault()
        void commitTicked()
      }}
    >
      <textarea
        rows={2}
        value={message}
        aria-label={tx('Commit message')}
        placeholder={tx('Commit message')}
        onChange={(event) => useWebGit.setState({ message: event.target.value })}
      />
      <button type="submit" className="web-primary" disabled={committing || count === 0 || !message.trim()}>
        {committing ? tx('Committing…') : tx`Commit (${count})`}
      </button>
    </form>
  )
}

export function WebGit() {
  const tx = useTx()
  useGitRefresh()
  const phone = useLayoutSize() === 'phone'
  const state = useWebGit()
  const [tab, setTab] = useState<Tab>('changes')
  const root = currentRoot(state)

  if (!root) {
    return (
      <div className="web-git">
        {state.problem && <p role="alert">{state.problem}</p>}
        {state.loaded && !state.problem && <p className="web-empty">{tx('This project has no Git repository.')}</p>}
      </div>
    )
  }

  const files = changesOf(state.status, state.roots, root.root)
  const count = files.length
  const show = (data: Parameters<typeof showDiff>[0]) => {
    if (phone) showScreen('work')
    showDiff(data, phone)
  }
  const tabs: { id: Tab; label: string }[] = [
    { id: 'changes', label: tx`Changes (${count})` },
    { id: 'history', label: tx('History') },
  ]
  return (
    <div className="web-git">
      <div className="web-scroll">
        {tab === 'changes' ? (
          <Changes files={files} open={(file) => show(changeDiff(file))} />
        ) : (
          <ul aria-label={tx('History')}>
            {state.commits.map((commit) => (
              <CommitRow
                key={commit.id}
                root={root.root}
                commit={commit}
                open={(file) => show(commitDiff(root.root, commit, file))}
              />
            ))}
          </ul>
        )}
        {tab === 'history' && state.loaded && state.commits.length === 0 && (
          <p className="web-empty">{tx('There are no commits yet.')}</p>
        )}
      </div>
      <div className="web-dock">
        {state.problem && <p role="alert">{state.problem}</p>}
        {tab === 'changes' && files.length > 0 && (
          <CommitForm count={files.filter((file) => ticked(file, state.picks)).length} />
        )}
        {state.roots.length > 1 && (
          <Select
            searchable
            value={root.root}
            options={state.roots.map(({ root: path }) => ({
              value: path, label: path.split('/').at(-1) ?? path, detail: path, verbatim: true,
            }))}
            onChange={chooseRepository}
            aria-label="Repository"
          />
        )}
        <div className="web-actions">
          <div className="web-choice" role="group" aria-label="Git">
            {tabs.map(({ id, label }) => (
              <button key={id} type="button" aria-pressed={tab === id} onClick={() => setTab(id)}>
                {label}
              </button>
            ))}
          </div>
          <span className="web-branch">
            <Icon name="branch" size={14} />
            <span>{root.head ?? root.headCommit?.slice(0, 8) ?? ''}</span>
          </span>
        </div>
      </div>
    </div>
  )
}

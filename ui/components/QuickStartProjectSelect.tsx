import React, { useEffect, useId, useMemo, useRef, useState } from 'react'

import { Icon } from '../ide/ui'
import { filterProjects, type QuickStartProject } from '../utils/sessionQuickStart'

interface QuickStartProjectSelectProps {
  projects: readonly QuickStartProject[]
  initiallyOpen?: boolean
  /** The chosen project's key. */
  value: string | null
  onChange: (key: string) => void
}

/** Rows the open list shows before it scrolls. */
export const VISIBLE_PROJECT_ROWS = 5
const ROW_HEIGHT = 26

const ROW_STYLE = { height: ROW_HEIGHT }
const rowClass = 'flex w-full flex-none items-center gap-2 rounded px-2 text-left'

function ProjectRow({ project }: { project: QuickStartProject }) {
  return (
    <>
      <Icon name="folder" size={16} className="flex-none text-[var(--fg-muted)]" />
      <span className="max-w-[48%] shrink-0 truncate">{project.label}</span>
      <span className="min-w-0 flex-1 truncate text-[11.5px] text-[var(--fg-muted)]">{project.cwd}</span>
    </>
  )
}

/**
 * The quick start's project choice: a button showing the chosen project that opens a searchable
 * list, at most five rows tall with the rest scrolled.
 */
export const QuickStartProjectSelect: React.FC<QuickStartProjectSelectProps> = ({ projects, value, onChange, initiallyOpen = false }) => {
  const [open, setOpen] = useState(initiallyOpen)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(() => Math.max(0, projects.findIndex(item => item.key === value)))
  const trigger = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const matches = useMemo(() => filterProjects(projects, query), [projects, query])
  const chosen = projects.find(item => item.key === value) ?? null

  // The active row stays in view: the chosen one when the list opens, then the keyboard's.
  useEffect(() => {
    if (open) listRef.current?.children[active]?.scrollIntoView?.({ block: 'nearest' })
  }, [open, active])

  const close = () => {
    setOpen(false)
    setQuery('')
    trigger.current?.focus()
  }
  const choose = (key: string) => {
    onChange(key)
    close()
  }
  const toggle = () => {
    if (open) return close()
    setActive(Math.max(0, projects.findIndex(item => item.key === value)))
    setOpen(true)
  }
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (matches.length === 0) return
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive((active + step + matches.length) % matches.length)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      const target = matches[active]
      if (target) choose(target.key)
    } else if (event.key === 'Escape') {
      // Closes only the list; the quick start popup stays.
      event.preventDefault()
      event.stopPropagation()
      close()
    }
  }

  return (
    <div className="flex flex-col px-1">
      <button
        type="button"
        ref={trigger}
        aria-label="Project"
        data-tooltip={chosen?.cwd}
        data-tooltip-focus=""
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={toggle}
        style={ROW_STYLE}
        className={`${rowClass} cursor-pointer border border-[var(--border-strong)] hover:border-[var(--accent)] ${open ? 'rounded-b-none border-b-0' : ''}`}
      >
        {chosen ? <ProjectRow project={chosen} /> : <span className="text-[var(--fg-muted)]">Choose a project</span>}
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={12} className="ml-auto flex-none text-[var(--fg-muted)]" />
      </button>
      {open && (
        <div className="flex flex-col gap-1 rounded-b border border-[var(--border-strong)] p-1">
          <input
            autoFocus
            type="text"
            role="combobox"
            aria-label="Search projects"
            aria-expanded
            aria-controls={listId}
            aria-activedescendant={matches[active] ? `${listId}-${matches[active].key}` : undefined}
            placeholder="Search projects"
            value={query}
            onChange={event => {
              setQuery(event.target.value)
              setActive(0)
            }}
            onKeyDown={onKeyDown}
            className="h-[24px] w-full rounded border border-[var(--border-strong)] bg-transparent px-2 text-[var(--fg)] outline-none focus:border-[var(--accent)]"
          />
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label="Projects"
            className="flex flex-col overflow-y-auto"
            style={{ maxHeight: VISIBLE_PROJECT_ROWS * ROW_HEIGHT }}
          >
            {matches.map((item, index) => (
              <div
                key={item.key}
                id={`${listId}-${item.key}`}
                role="option"
                data-tooltip={item.cwd}
                aria-selected={item.key === value}
                onMouseDown={event => event.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(item.key)}
                style={ROW_STYLE}
                className={`${rowClass} cursor-pointer${index === active ? ' bg-[var(--bg-selected)]' : ''}`}
              >
                <ProjectRow project={item} />
                {item.key === value && <Icon name="check" size={14} className="flex-none text-[var(--accent)]" />}
              </div>
            ))}
          </div>
          {matches.length === 0 && <div className="px-2 py-1 text-[var(--fg-muted)]">No matching projects</div>}
        </div>
      )}
    </div>
  )
}

/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { filterProjects, type QuickStartProject } from '../../utils/sessionQuickStart'
import { QuickStartProjectSelect, VISIBLE_PROJECT_ROWS } from '../QuickStartProjectSelect'

const project = (name: string): QuickStartProject =>
  ({ key: `k-${name}`, label: name, cwd: `D:/work/${name}`, workspaceId: 'w1' })

const PROJECTS = ['api', 'web', 'docs', 'infra', 'mobile', 'design', 'billing'].map(project)

function Harness({ onChange = vi.fn(), initial = 'k-api' }: { onChange?: (key: string) => void; initial?: string }) {
  const [value, setValue] = useState<string | null>(initial)
  return (
    <QuickStartProjectSelect
      projects={PROJECTS}
      value={value}
      onChange={(key) => {
        setValue(key)
        onChange(key)
      }}
    />
  )
}

afterEach(cleanup)

describe('filterProjects', () => {
  it('matches the name or the folder, ignoring case and surrounding spaces', () => {
    expect(filterProjects(PROJECTS, '  WE ').map((p) => p.label)).toEqual(['web'])
    expect(filterProjects(PROJECTS, 'work/inf').map((p) => p.label)).toEqual(['infra'])
    expect(filterProjects(PROJECTS, '')).toHaveLength(PROJECTS.length)
  })
})

describe('QuickStartProjectSelect', () => {
  it('opens to the chosen project initially and stays closed after the user collapses it', () => {
    const onChange = vi.fn()
    const picker = <QuickStartProjectSelect projects={PROJECTS} value="k-billing" onChange={onChange} initiallyOpen />
    const view = render(picker)
    const button = screen.getByRole('button', { name: 'Project' })
    expect(button).toHaveAttribute('aria-expanded', 'true')
    const search = screen.getByRole('combobox', { name: 'Search projects' })
    expect(search).toHaveFocus()
    expect(search).toHaveAttribute('aria-activedescendant', screen.getByRole('option', { name: /billing/ }).id)
    fireEvent.click(button)
    view.rerender(<QuickStartProjectSelect projects={[...PROJECTS]} value="k-billing" onChange={onChange} initiallyOpen />)
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(button).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(button)
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' })
    expect(onChange).toHaveBeenCalledExactlyOnceWith('k-billing')
  })

  it('shows the chosen project closed and opens a list five rows tall that scrolls', () => {
    render(<Harness />)
    expect(screen.getByRole('button', { name: 'Project' }).textContent).toContain('api')
    expect(screen.queryByRole('listbox')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Project' }))
    const list = screen.getByRole('listbox', { name: 'Projects' })
    expect(screen.getAllByRole('option')).toHaveLength(PROJECTS.length)
    expect(list.style.maxHeight).toBe(`${VISIBLE_PROJECT_ROWS * 26}px`)
    expect(list.className).toContain('overflow-y-auto')
    expect(screen.getByRole('option', { name: /api/ }).getAttribute('aria-selected')).toBe('true')
  })

  it('filters as the user types and chooses with the keyboard', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Project' }))
    const search = screen.getByRole('combobox', { name: 'Search projects' })
    fireEvent.change(search, { target: { value: 'i' } })
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      expect.stringContaining('api'),
      expect.stringContaining('infra'),
      expect.stringContaining('mobile'),
      expect.stringContaining('design'),
      expect.stringContaining('billing'),
    ])
    fireEvent.keyDown(search, { key: 'ArrowDown' })
    fireEvent.keyDown(search, { key: 'Enter' })
    expect(onChange).toHaveBeenCalledWith('k-infra')
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByRole('button', { name: 'Project' }).textContent).toContain('infra')
  })

  it('says when nothing matches, and Escape closes only the list', () => {
    const onDocumentEscape = vi.fn()
    document.addEventListener('keydown', onDocumentEscape)
    render(<Harness />)
    fireEvent.click(screen.getByRole('button', { name: 'Project' }))
    const search = screen.getByRole('combobox', { name: 'Search projects' })
    fireEvent.change(search, { target: { value: 'zzz' } })
    expect(screen.queryAllByRole('option')).toHaveLength(0)
    expect(screen.getByText('No matching projects')).toBeTruthy()
    fireEvent.keyDown(search, { key: 'Escape' })
    expect(screen.queryByRole('listbox')).toBeNull()
    expect(onDocumentEscape).not.toHaveBeenCalled()
    document.removeEventListener('keydown', onDocumentEscape)
  })

  it('scrolls the chosen project into view when the list opens', () => {
    const scrolled: string[] = []
    const scrollIntoView = vi.fn(function (this: Element) {
      scrolled.push(this.textContent ?? '')
    })
    Element.prototype.scrollIntoView = scrollIntoView
    render(<Harness initial="k-billing" />)
    fireEvent.click(screen.getByRole('button', { name: 'Project' }))
    expect(scrolled.at(-1)).toContain('billing')
    Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
  })

  it('chooses a project by click', () => {
    const onChange = vi.fn()
    render(<Harness onChange={onChange} />)
    fireEvent.click(screen.getByRole('button', { name: 'Project' }))
    fireEvent.click(screen.getByRole('option', { name: /billing/ }))
    expect(onChange).toHaveBeenCalledWith('k-billing')
  })
})

/**
 * Reads a Cargo target folder for clean-target.mjs: its size, its age, the profiles with their
 * removable folders, and the files that show whether something is using it.
 */
import path from 'node:path'

import { isCargoLock, isRunnable } from './clean-target-use.mjs'

// .fingerprint goes first: without it Cargo rebuilds the unit, so a removal that stops half-way
// can never leave Cargo trusting outputs that are gone.
export const INTERMEDIATE_DIRS = ['.fingerprint', 'build', 'deps']
const UNIT_DIRS = new Set(['incremental', ...INTERMEDIATE_DIRS])
// A folder is renamed before it is deleted, so Cargo sees it whole or not at all, and a removal
// that was interrupted is recognisable by this suffix.
export const TRASH = '.clean-target-trash'
// Shipped content. It may use Cargo's folder names, so no profile is ever looked for in here.
const SHIPPED_DIRS = new Set(['bundle', 'builtin-plugins', 'builtinThemes'])

/**
 * Only Cargo's own markers make a profile. A removal takes .fingerprint away first; the lock file
 * stays, so an interrupted removal is still found.
 */
function isProfileDir(entries) {
  return entries.some(
    (entry) =>
      (entry.isDirectory() && entry.name === '.fingerprint') ||
      (entry.isFile() && isCargoLock(entry.name)),
  )
}

/** Size, age and Cargo profiles of a folder. Links and junctions are noted, never entered. */
export function scanFolder(folder, fsApi) {
  const inodes = new Map()
  const scan = { bytes: 0, newestMs: 0, changing: false, hasLink: false, hasCi: false }
  Object.assign(scan, { profiles: [], lockFiles: [], runnables: [] })

  /** Something a build removed while we were looking. */
  const vanished = (error) => {
    if (error.code !== 'ENOENT') throw error
    scan.changing = true
  }

  const addFile = (file, name, unit) => {
    let stat
    try {
      stat = fsApi.lstatSync(file, { bigint: true })
    } catch (error) {
      vanished(error)
      return
    }
    const key = stat.ino ? `${stat.dev}:${stat.ino}` : file
    let inode = inodes.get(key)
    if (!inode) {
      inode = { size: Number(stat.size), links: Number(stat.nlink) }
      inodes.set(key, inode)
      scan.bytes += inode.size
    }
    const modified = Number(stat.mtimeMs)
    scan.newestMs = Math.max(scan.newestMs, modified)
    if (isCargoLock(name)) scan.lockFiles.push(file)
    else if (!['incremental', '.fingerprint'].includes(unit?.name) && isRunnable(name)) {
      scan.runnables.push(file)
    }
    if (!unit) return
    unit.newestMs = Math.max(unit.newestMs, modified)
    unit.files.push(inode)
  }

  /** `search` is off inside a profile and inside shipped content. */
  const visit = (dir, unit, search) => {
    let entries
    try {
      entries = fsApi.readdirSync(dir, { withFileTypes: true })
    } catch (error) {
      vanished(error)
      return
    }
    let profile = null
    if (search && isProfileDir(entries)) {
      profile = { dir, units: new Map(), trash: [] }
      scan.profiles.push(profile)
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isSymbolicLink()) {
        scan.hasLink = true
      } else if (entry.isFile()) {
        addFile(full, entry.name, unit)
      } else if (entry.isDirectory()) {
        const topLevel = dir === folder || path.basename(dir) === 'target'
        if (topLevel && /^ci-/i.test(entry.name)) {
          scan.hasCi = true
          continue
        }
        let child = unit
        const leftover = entry.name.endsWith(TRASH)
        const kind = leftover ? entry.name.slice(0, -TRASH.length) : entry.name
        if (profile && UNIT_DIRS.has(kind)) {
          child = { path: full, name: kind, files: [], newestMs: 0 }
          if (leftover) profile.trash.push(child)
          else profile.units.set(kind, child)
        }
        visit(full, child, search && !profile && !SHIPPED_DIRS.has(entry.name))
      }
    }
  }

  visit(folder, null, true)
  return scan
}

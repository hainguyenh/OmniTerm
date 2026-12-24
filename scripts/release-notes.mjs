#!/usr/bin/env node
/**
 * release-notes.mjs — writes the GitHub release page (`release_notes.md`): the changelog section of
 * the released tag and a download table for each kind of file in `release-artifacts/`.
 *
 * GitHub adds its own **Contributors** block, with avatars, for everyone the page mentions. The page
 * therefore has no such section of its own, only one line of mentions inside the folded changelog.
 *
 * Used by .github/workflows/build-release.yml with TAG and REPO set.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { isMain } from './is-main.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PLUGIN_EXTENSION = '.oiplugin'

/** The body under `## [tag]`, or under `## [Unreleased]` when the tag has no section yet. */
export function changelogSection(changelog, tag) {
  const sections = new Map()
  let lines = null
  for (const line of changelog.split(/\r?\n/)) {
    const heading = /^##\s+\[(.*?)\]/.exec(line)?.[1]
    if (heading !== undefined) {
      lines = []
      const name = heading.trim().replace(/^v/, '')
      // The newest section comes first; an older one with the same heading must not replace it.
      if (!sections.has(name)) sections.set(name, lines)
    } else lines?.push(line)
  }
  const body = (name) => sections.get(name)?.join('\n').trim() ?? ''
  return body(tag.trim().replace(/^v/, '')) || body('Unreleased')
}

/** The commits a release adds: since the tag before it, or since the newest tag when it has none yet. */
export function commitRange(tags, tag) {
  const at = tags.indexOf(tag)
  if (at >= 0) return at < tags.length - 1 ? `${tags[at + 1]}..${tag}` : tag
  return tags.length > 0 ? `${tags[0]}..HEAD` : 'HEAD'
}

/** GitHub accounts among `name|email` lines. A person's plain name cannot be mentioned and is left out. */
export function contributorLogins(log) {
  const logins = new Map()
  for (const line of log.split('\n')) {
    const [name = '', email = ''] = line.trim().split('|')
    if (/github-actions|\[bot\]/i.test(line)) continue
    const login = /^(?:\d+\+)?([^@]+)@users\.noreply\.github\.com$/i.exec(email)?.[1] ?? name.trim().replace(/^@/, '')
    if (/^[a-z\d](?:[a-z\d-]{0,38})$/i.test(login)) logins.set(login.toLowerCase(), login)
  }
  return [...logins.values()]
}

/** Which table a file belongs to and what it is; null for one the page does not list. */
export function describeFile(name, pluginNames = new Map()) {
  if (name.endsWith(PLUGIN_EXTENSION)) {
    const id = /^(.+?)-\d+\.\d+\.\d+/.exec(name)?.[1]
    return { group: 'Plugins', text: pluginNames.get(id) ?? 'Plugin' }
  }
  const portable = name.includes('portable')
  if (name.endsWith('.exe')) return { group: 'Windows', text: portable ? 'Portable (.exe)' : 'Installer (.exe)' }
  if (name.endsWith('.zip') && portable) return { group: 'Windows', text: 'Portable (.zip)' }
  if (name.endsWith('.AppImage')) return { group: 'Linux', text: 'AppImage' }
  if (name.endsWith('.deb')) return { group: 'Linux', text: 'Debian / Ubuntu (.deb)' }
  if (name.endsWith('.dmg')) return { group: 'macOS', text: 'Disk Image (.dmg)' }
  return null
}

const INTRO = {
  Plugins: 'These come with OmniTerm. To install one by hand, open **Settings › Plugins** and choose'
    + ' **Install Plugin from Package File…** in the gear menu.\n\n',
}

export function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(2)} KB`
  return `${bytes} B`
}

export function releaseNotes({ tag, repo, changelog = '', logins = [], files, pluginNames }) {
  const thanks = logins.length > 0 ? `Thanks to ${logins.map((login) => `@${login}`).join(', ')}.\n\n` : ''
  const folded = `<details>\n<summary>Click to view full changelog</summary>\n\n${changelog}\n\n${thanks}</details>\n\n`
  let page = changelog ? `## What's Changed\n\n${folded}` : thanks
  page += '## Downloads\n\n'
  const described = files.map((file) => ({ ...file, ...describeFile(file.name, pluginNames) }))
  for (const group of ['Windows', 'Linux', 'macOS', 'Plugins']) {
    const rows = described.filter((file) => file.group === group).sort((a, b) => a.name.localeCompare(b.name))
    if (rows.length === 0) continue
    page += `### ${group}\n\n${INTRO[group] ?? ''}| File | Description | Size |\n| :--- | :--- | :--- |\n`
    for (const { name, text, size } of rows) {
      const url = `https://github.com/${repo}/releases/download/${tag}/${encodeURIComponent(name)}`
      page += `| [\`${name}\`](${url}) | ${text} | ${formatSize(size)} |\n`
    }
    page += '\n'
  }
  return page
}

function readPluginNames(folder = path.join(ROOT, 'plugins', 'official')) {
  const field = (manifest, key) => new RegExp(`^${key}\\s*=\\s*"([^"]+)"`, 'm').exec(manifest)?.[1]
  return new Map(readdirSync(folder).map((dir) => {
    const manifest = readFileSync(path.join(folder, dir, 'plugin.toml'), 'utf8')
    return [field(manifest, 'id'), field(manifest, 'name')]
  }))
}

function main() {
  const { TAG: tag, REPO: repo } = process.env
  if (!tag || !repo) throw new Error('TAG and REPO are required')
  const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' })
  const tags = git('tag', '--list', 'v*', '--sort=-v:refname').split('\n').map((t) => t.trim()).filter(Boolean)
  const artifacts = path.join(ROOT, 'release-artifacts')
  const files = readdirSync(artifacts, { recursive: true })
    .map((file) => ({ name: path.basename(file), stats: statSync(path.join(artifacts, file)) }))
    .filter(({ stats }) => stats.isFile())
    .map(({ name, stats }) => ({ name, size: stats.size }))
  const changelog = path.join(ROOT, 'CHANGELOG.md')
  const page = releaseNotes({
    tag,
    repo,
    files,
    changelog: existsSync(changelog) ? changelogSection(readFileSync(changelog, 'utf8'), tag) : '',
    logins: contributorLogins(git('log', commitRange(tags, tag), '--pretty=format:%an|%ae')),
    pluginNames: readPluginNames(),
  })
  writeFileSync(path.join(ROOT, 'release_notes.md'), page, 'utf8')
  console.log(`Generated release_notes.md:\n${page}`)
}

if (isMain(import.meta.url)) main()

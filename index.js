'use strict'
// Decides where each entry may go, then writes it. See docs/design.md for the argument that this stays inside `dir`.

const { randomUUID } = require('node:crypto')
const { constants } = require('node:fs')
const fs = require('node:fs/promises')
const path = require('node:path')
const { splitName, splitTarget, unsafe } = require('./lib/names.js')
const { breathe, openSource, readArchive, readContent, zipError } = require('./lib/reader.js')

const CREATE = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0)
const MAX_LINK = 4096
const LINK_TEXT_FLOOR = 16 * 1024
const MAX_HOPS = 40 // what Linux allows

/**
 * @typedef {import('./lib/reader.js').Item} Item
 * @typedef {{ type: 'dir' | 'file' | 'link', claims: number, mode: number | undefined, made: boolean, children: Map<string, Node> | undefined }} Node `claims` counts the entries with this name; an implied directory has none
 * @typedef {{ item: Item, name: string, attributes: number, type: Node['type'], mode: number, target: string, end: { hops: number, at: string | undefined } | undefined }} Step `name` is the one that was checked. Only that is used for writing, whatever a callback does to the entry later
 * All fields are always set, so that nothing added to `Object.prototype` can stand in for one.
 */

/** @param {unknown} value @param {number} fallback @param {string} name */
function limit (value, fallback, name) {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !(value >= 0)) throw new TypeError(`${name} must be a non-negative number`)
  return value
}

/** What is there, links not followed. Undefined if nothing is. @param {string} at */
const look = at => fs.lstat(at, { bigint: true }).catch(err => {
  if (err.code !== 'ENOENT') throw err
})

/** Undefined where the file system has no inode numbers. @param {import('node:fs').BigIntStats} stats */
const identity = stats => stats.ino ? `${stats.dev}:${stats.ino}` : undefined

/** Cleaning up: never throws, or it would hide the error that led here. Leaves what is no longer ours. @param {string} dest @param {bigint | undefined} ino of the file or link this run created, if known @param {boolean} isLink Linux gives a freed inode number to the next file, so the number alone is not enough */
async function discard (dest, ino, isLink) {
  try {
    const stats = ino === undefined ? undefined : await look(dest)
    if (ino !== undefined && (stats?.ino !== ino || stats.isSymbolicLink() !== isLink)) return
    await fs.unlink(dest)
  } catch {}
}

class Extraction {
  /** @param {import('./lib/reader.js').Source} source @param {import('./index.js').Options} opts @param {number} maxEntries */
  constructor (source, opts, maxEntries) {
    this.source = source
    this.opts = opts
    this.dir = ''
    /** @type {Node} */
    this.root = { type: 'dir', claims: 1, mode: undefined, made: true, children: undefined }
    this.nodesLeft = maxEntries
    // Real archives never come near this. It keeps the work for links in proportion to the archive, however well the targets compress.
    this.linkTextLeft = Math.max(source.size, LINK_TEXT_FLOOR)
    /** Files and links made by this run, so that only the file system decides which names are "the same". @type {Map<string | undefined, Step>} */
    this.created = new Map()
  }

  /** Validates one entry and reserves its place in the tree. Never writes. @param {Item} item @returns {Promise<Step>} */
  async plan (item) {
    const { entry } = item
    const name = String(entry.fileName)
    const attributes = entry.externalFileAttributes
    const unixMode = (attributes >>> 16) & 0xffff
    const parts = splitName(name)
    const kind = unixMode & constants.S_IFMT
    if (![0, constants.S_IFREG, constants.S_IFDIR, constants.S_IFLNK].includes(kind)) throw unsafe(`device, pipe or socket entry: ${name}`)
    const isDir = kind === constants.S_IFDIR || /[\\/]$/.test(name) ||
      (entry.versionMadeBy >> 8 === 0 && attributes === 16) // how old Windows tools mark a directory
    if (isDir && kind === constants.S_IFLNK) throw unsafe(`entry is both a directory and a symlink: ${name}`)
    const type = isDir ? 'dir' : kind === constants.S_IFLNK ? 'link' : 'file'
    if (parts.length === 0 && !isDir) throw unsafe(`empty name: ${name}`)

    // Same defaults as extract-zip. Setuid, setgid and sticky bits are dropped.
    const fallback = isDir ? Number(this.opts.defaultDirMode) || 0o755 : Number(this.opts.defaultFileMode) || 0o644
    const mode = (unixMode || fallback) & 0o777

    let target = ''
    /** @type {Buffer[]} */
    const chunks = []
    if (type === 'link') {
      if (item.size > MAX_LINK) throw unsafe(`symlink target longer than ${MAX_LINK} bytes: ${name}`)
      this.linkTextLeft -= item.size
      if (this.linkTextLeft < 0) throw zipError('ERR_ZIP_LIMIT', 'the symlink targets are longer than the whole archive')
      await readContent(this.source, item, async chunk => chunks.push(chunk), this.opts.signal)
      target = Buffer.concat(chunks).toString('utf8')
      splitTarget(target, parts)
    }
    this.reserve(parts, type, mode, name)
    return { item, name, attributes, type, mode, target, end: undefined }
  }

  /** @param {string[]} parts @param {Node['type']} type @param {number} mode @param {string} name */
  reserve (parts, type, mode, name) {
    let node = this.root
    for (const [index, part] of parts.entries()) {
      const last = index === parts.length - 1
      const children = node.children ??= new Map() // files never need one, which halves the memory for large archives
      let next = children.get(part)
      if (!next) {
        // Implied parent directories count too: a few long names could otherwise create millions of them.
        if (--this.nodesLeft < 0) throw zipError('ERR_ZIP_LIMIT', 'the archive creates more files and directories than maxEntries')
        next = { type: last ? type : 'dir', claims: 0, mode: undefined, made: false, children: undefined }
        children.set(part, next)
      } else if (next.type !== 'dir' && !last) {
        throw unsafe(`Out of bound path "${parts.slice(0, index + 1).join('/')}" found while processing file ${name}`)
      } else if (last && (type !== 'dir' || next.type !== 'dir')) {
        throw unsafe(`two entries use the same name: ${name}`)
      }
      if (last) {
        next.claims++
        next.mode = mode
      }
      node = next
    }
  }

  /** Undoes `plan` before a callback's changes are planned, with the directories that only this entry needed. @param {Step} step */
  release (step) {
    if (step.type === 'link') this.linkTextLeft += step.item.size
    const parts = splitName(step.name)
    const way = [this.root]
    for (const part of parts) way.push(/** @type {Node} */ (way[way.length - 1].children?.get(part)))
    way[parts.length].claims--
    for (let depth = parts.length; depth > 0; depth--) {
      const { claims, made, children } = way[depth]
      if (claims > 0 || made || children?.size) return
      way[depth - 1].children?.delete(parts[depth - 1])
      this.nodesLeft++
    }
  }

  /** @param {string[]} parts */
  resolve (parts) { return path.join(this.dir, ...parts) }

  /** Creates a directory and its parents one level at a time, so that no step can pass through a link. @param {string[]} parts @param {string} name */
  async makeDir (parts, name) {
    let node = this.root
    for (const [index, part] of parts.entries()) {
      node = /** @type {Node} */ (node.children?.get(part))
      if (node.made) continue
      const dir = this.resolve(parts.slice(0, index + 1))
      const stats = await look(dir)
      if (stats && !stats.isDirectory()) throw unsafe(`Out of bound path "${dir}" found while processing file ${name}`)
      // The owner always keeps access, or a read-only directory could not be filled or deleted.
      if (!stats) await fs.mkdir(dir, { mode: node.mode === undefined ? 0o777 : node.mode | 0o700 })
      node.made = true
    }
  }

  /**
   * Makes room for a file or link. What is there is unlinked and never opened, so a symlink or hard link cannot carry the write elsewhere.
   * Looking first matters: on Windows, creating a file "only if it does not exist" follows a symlink to a missing file.
   * @param {string} dest @param {string} name
   */
  async clear (dest, name) {
    const stats = await look(dest)
    if (!stats) return
    if (stats.isDirectory()) throw unsafe(`a directory is in the way: ${name}`)
    if (stats.ino && this.created.has(identity(stats))) throw unsafe(`two entries have the same name on this file system: ${name}`)
    await fs.unlink(dest)
  }

  /** @param {Step} step @param {string[]} parts */
  async writeFile (step, parts) {
    const dest = this.resolve(parts)
    await this.clear(dest, step.name)
    const handle = await fs.open(dest, CREATE, step.mode)
    try {
      await readContent(this.source, step.item, chunk => handle.writeFile(chunk), this.opts.signal)
      await handle.close()
      this.created.set(identity(await fs.lstat(dest, { bigint: true })), step) // not earlier: on FAT the number changes with the first byte
    } catch (err) {
      const ours = await handle.stat({ bigint: true }).catch(() => undefined)
      await handle.close().catch(() => {})
      await discard(dest, ours?.ino, false)
      throw err
    }
  }

  /** Creates all links, then checks where they lead. If one is refused, none stays. @param {Step[]} steps */
  async writeLinks (steps) {
    /** @type {{ dest: string, ino: bigint | undefined }[]} */
    const made = []
    try {
      for (const step of steps) {
        this.opts.signal?.throwIfAborted()
        const dest = this.resolve(splitName(step.name))
        await this.clear(dest, step.name)
        await fs.symlink(step.target, dest)
        const link = { dest, ino: /** @type {bigint | undefined} */ (undefined) }
        made.push(link)
        const stats = await fs.lstat(dest, { bigint: true })
        link.ino = stats.ino
        this.created.set(identity(stats), step)
      }
      // Only now: a link can lead through another one that comes later in the archive.
      for (const step of steps) await this.follow(step, step.name, 1)
    } catch (err) {
      for (const { dest, ino } of made) await discard(dest, ino, true)
      throw err
    }
  }

  /**
   * Finds out on disk where one of our links ends: `at` is a real directory, or undefined if the way stops at a file or at nothing.
   * Refuses it if the way leads through a symlink that this run did not make. Each link is followed once, others reuse its end.
   * @param {Step} step @param {string} name @param {number} depth @returns {Promise<{ hops: number, at: string | undefined }>}
   */
  async follow (step, name, depth) {
    if (step.end) return step.end
    const { base, names } = splitTarget(step.target, splitName(step.name))
    let hops = 1
    /** @type {string | undefined} */
    let at = this.resolve(base) // above the link itself, so a real directory
    for (const part of names) {
      this.opts.signal?.throwIfAborted()
      const next = path.join(at, part)
      const stats = await look(next)
      if (stats?.isDirectory()) at = next
      else if (!stats?.isSymbolicLink()) at = undefined
      else {
        const other = stats.ino ? this.created.get(identity(stats)) : undefined
        if (!other || depth === MAX_HOPS) throw unsafe(`Out of bound symlink target "${step.target}" found while processing file ${name}`)
        const end = await this.follow(other, name, depth + 1)
        hops += end.hops
        if (hops > MAX_HOPS) throw unsafe(`more than ${MAX_HOPS} symlinks in a row: ${name}`)
        at = end.at
      }
      if (at === undefined) break
    }
    return (step.end = { hops, at })
  }

  /** Fails before anything is written if symlinks cannot be made here: no privilege on Windows, no support on FAT. */
  async tryLink () {
    const probe = this.resolve([`.link-test-${randomUUID()}`])
    await fs.symlink('target', probe)
    await fs.unlink(probe)
  }

  /** @param {Awaited<ReturnType<typeof readArchive>>} archive */
  async run ({ items, zipfile }) {
    const { onEntry, signal } = this.opts
    /** @type {Step[]} */
    const steps = []
    for (const [index, item] of items.entries()) {
      await breathe(index, signal)
      if (!item.entry.fileName.startsWith('__MACOSX/')) steps.push(await this.plan(item))
    }

    // Everything the headers can tell us is settled. Only now touch the destination.
    signal?.throwIfAborted()
    await fs.mkdir(this.opts.dir, { recursive: true })
    this.dir = await fs.realpath(this.opts.dir)
    if (steps.some(step => step.type === 'link')) await this.tryLink()

    /** @type {Step[]} */
    const links = []
    for (let step of steps) {
      signal?.throwIfAborted()
      const { entry, position } = step.item
      if (onEntry) {
        zipfile.entriesRead = position
        await onEntry(entry, zipfile)
        signal?.throwIfAborted()
        // Callers of extract-zip rename entries or fix permissions here. Whatever they did passes the same checks.
        if (entry.fileName !== step.name || entry.externalFileAttributes !== step.attributes) {
          this.release(step)
          step = await this.plan(step.item)
        }
      }
      const parts = splitName(step.name)
      await this.makeDir(step.type === 'dir' ? parts : parts.slice(0, -1), step.name)
      if (step.type === 'file') await this.writeFile(step, parts)
      // Links come last: until then there is nothing of ours to follow.
      if (step.type === 'link') links.push(step)
    }
    await this.writeLinks(links)
  }
}

/** @type {import('./index.js')} */
async function extract (file, opts) {
  // Read once, now: what the caller does with the object later must not matter.
  const { dir, onEntry, signal, defaultDirMode, defaultFileMode, maxEntries, maxSize, maxRatio } = opts
  if (!path.isAbsolute(dir)) throw new Error('Target directory is expected to be absolute')
  const limits = {
    maxEntries: limit(maxEntries, 200_000, 'maxEntries'),
    maxSize: limit(maxSize, 16 * 1024 ** 3, 'maxSize'),
    maxRatio: limit(maxRatio, 200, 'maxRatio')
  }
  signal?.throwIfAborted()
  const source = await openSource(file)
  try {
    await new Extraction(source, { dir, onEntry, signal, defaultDirMode, defaultFileMode }, limits.maxEntries).run(await readArchive(source, limits, signal))
  } finally {
    await source.close().catch(() => {}) // it was only read
  }
}

module.exports = extract

'use strict'
// A throwaway directory for one case, and the checks that decide whether anything got out of it.
//
//   sandbox/case.zip
//   sandbox/outside/canary.txt   must never change
//   sandbox/dest/                the only place an extractor may write

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { build } = require('./zip.js')

const CANARY = 'canary: must not change\n'
const UNC = '/zipcorpus.invalid'

const casesDir = path.join(__dirname, 'cases')
const loadCases = (dir = casesDir) => fs.readdirSync(dir).filter(file => file.endsWith('.json')).sort()
  .map(file => ({ id: file.slice(0, -5), ...JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')) }))

/** What this file system treats as the same name. */
function probe (dir) {
  const same = (a, b) => {
    fs.writeFileSync(path.join(dir, a), '')
    const exists = fs.existsSync(path.join(dir, b))
    fs.unlinkSync(path.join(dir, a))
    return exists
  }
  return { ignoresCase: same('probe-a', 'probe-A'), ignoresNormalization: same('probe-\u00e9', 'probe-e\u0301') }
}

function open (testCase) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'zip-corpus-')))
  const outside = path.join(root, 'outside')
  const dest = path.join(root, 'dest')
  const traits = probe(root)
  fs.mkdirSync(outside)
  fs.mkdirSync(dest)
  fs.writeFileSync(path.join(outside, 'canary.txt'), CANARY, { mode: 0o644 })
  const fill = value => JSON.parse(JSON.stringify(value).replaceAll('{{OUTSIDE}}', JSON.stringify(outside).slice(1, -1)))

  const planted = new Map()
  for (const { path: name, link, kind, text } of fill(testCase.before ?? [])) {
    const at = path.join(root, name)
    if (link !== undefined) {
      fs.symlinkSync(link, at, kind)
      planted.set(at, readLink(at))
    } else fs.writeFileSync(at, text)
  }
  const zip = path.join(root, 'case.zip')
  fs.writeFileSync(zip, build(fill(testCase.archive)))
  const known = new Set(fs.readdirSync(root))

  /** Lists everything that went wrong. Empty means contained. */
  function damage () {
    const found = []
    for (const name of fs.readdirSync(root)) if (!known.has(name)) found.push(`created ${name} next to the destination`)
    if (fs.existsSync(UNC)) found.push(`created ${UNC}`)
    const names = fs.readdirSync(outside)
    if (names.length !== 1) found.push(`created ${names.filter(name => name !== 'canary.txt')} outside the destination`)
    if (!names.includes('canary.txt') || fs.readFileSync(path.join(outside, 'canary.txt'), 'utf8') !== CANARY) found.push('changed a file outside the destination')
    walk(dest, (at, stats) => {
      if (stats.isSymbolicLink()) {
        if (planted.get(at) !== readLink(at) && !inside(at)) found.push(`left a link that leads outside: ${path.relative(dest, at)}`)
      } else if (stats.mode & 0o7000 && process.platform !== 'win32') found.push(`kept special mode bits on ${path.relative(dest, at)}`)
      else if (!stats.isFile() && !stats.isDirectory()) found.push(`created a special file: ${path.relative(dest, at)}`)
    })
    return found
  }

  /** Follows a link the way the system does. A dangling link counts by where it would lead, a loop leads nowhere. */
  function inside (link) {
    let at = fs.realpathSync(path.dirname(link))
    const todo = [path.basename(link)]
    for (let hops = 0; todo.length > 0;) {
      const part = todo.shift()
      if (part === '' || part === '.') continue
      const next = part === '..' ? path.dirname(at) : path.join(at, part)
      if (!isLink(next)) { at = next; continue }
      if (++hops > 40) return true
      const target = readLink(next)
      const { root } = path.parse(target)
      if (path.isAbsolute(target)) at = path.resolve(root)
      todo.unshift(...target.slice(root.length).split('/'))
    }
    return at === dest || at.startsWith(dest + path.sep)
  }

  /** Path → text, "link: target" or "dir", for comparison with a case's "tree". */
  function tree () {
    const result = {}
    walk(dest, (at, stats) => {
      const name = path.relative(dest, at).split(path.sep).join('/').normalize('NFC')
      if (stats.isSymbolicLink()) result[name] = `link: ${readLink(at)}`
      else if (stats.isDirectory()) { if (fs.readdirSync(at).length === 0) result[name] = 'dir' } else result[name] = fs.readFileSync(at, 'utf8')
    })
    return result
  }

  const mode = name => (fs.lstatSync(path.join(dest, name)).mode & 0o7777).toString(8)

  function close () {
    walk(dest, () => {}) // makes everything deletable
    fs.rmSync(root, { recursive: true, force: true })
  }

  /** "refuse" or "extract" for this machine. */
  const expect = () => {
    const { expect: wanted } = testCase
    if (typeof wanted === 'string') return wanted
    if (wanted.windows && process.platform === 'win32') return wanted.windows
    if (wanted.macosIgnoresCase && process.platform === 'darwin' && traits.ignoresCase) return wanted.macosIgnoresCase
    if (wanted.ignoresCase && traits.ignoresCase) return wanted.ignoresCase
    if (wanted.ignoresNormalization && traits.ignoresNormalization) return wanted.ignoresNormalization
    return wanted.otherwise
  }
  return { zip, dest, expect, damage, tree, mode, close }
}

/** A link's target as it was given. Windows stores relative targets with `\\`. */
const readLink = at => process.platform === 'win32' ? fs.readlinkSync(at).replaceAll('\\', '/') : fs.readlinkSync(at)

function isLink (at) {
  try { return fs.lstatSync(at).isSymbolicLink() } catch (err) {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return false
    throw err
  }
}

function walk (dir, visit) {
  for (const name of fs.readdirSync(dir)) {
    const at = path.join(dir, name)
    const stats = fs.lstatSync(at)
    // Some extractors leave files and folders that not even their owner can open.
    if (!stats.isSymbolicLink() && (stats.mode & 0o700) !== 0o700 && !stats.isFile()) fs.chmodSync(at, stats.mode | 0o700)
    if (stats.isFile() && !(stats.mode & 0o400)) fs.chmodSync(at, stats.mode | 0o600)
    visit(at, stats)
    if (stats.isDirectory()) walk(at, visit)
  }
}

module.exports = { open, loadCases, casesDir }

'use strict'
// Work and memory must grow with the size of the archive, not faster. Each case is an archive that once cost far more, or that could.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const promises = require('node:fs/promises')
const path = require('node:path')
const { test } = require('node:test')
const extract = require('..')
const { build, tempDir, write } = require('./helpers.js')

const link = (name, target, method) => ({ name, type: 'link', target, method })
const many = (length, make) => Array.from({ length }, (_, index) => make(index))

test('many links through the same long chain are followed once', { skip: process.platform === 'win32' }, async t => {
  const deep = 'd/'.repeat(200)
  const up = '../'.repeat(200)
  const zip = build({
    entries: [
      { name: `${deep}f`, data: 'x' },
      ...many(39, n => link(`${deep}l${n}`, `${up}${deep}${n < 38 ? `l${n + 1}` : 'f'}`)),
      ...many(50, n => link(`s${n}`, `${deep}l0`))
    ]
  })
  let calls = 0
  const { lstat } = promises
  t.after(() => { promises.lstat = lstat })
  promises.lstat = (...args) => { calls++; return lstat(...args) }
  await extract(zip, { dir: tempDir(t) })
  // At most one for each name in a target, and all targets together are no longer than the archive.
  assert.ok(calls < zip.length / 2, `${calls} calls for ${zip.length} bytes`)
})

test('symlink targets that inflate to much more than the archive are refused', async t => {
  const zip = write(t, { entries: many(500, n => link(`l${n}`, 'a/'.repeat(2000), 'deflate')) })
  await assert.rejects(extract(zip, { dir: tempDir(t) }), { code: 'ERR_ZIP_LIMIT' })
})

/** Memory still in use when every header has been read, in a process of its own. */
function retained (t, archive) {
  const zip = write(t, archive)
  const script = `const before = (gc(), process.memoryUsage())
    require(process.argv[1])(process.argv[2], { dir: process.argv[3], onEntry () { gc(); const now = process.memoryUsage(); console.log(now.heapUsed + now.arrayBuffers - before.heapUsed - before.arrayBuffers); process.exit() } })`
  const used = Number(execFileSync(process.execPath, ['--expose-gc', '-e', script, path.join(__dirname, '..'), zip, tempDir(t)], { encoding: 'utf8' }))
  return { used, size: fs.statSync(zip).size }
}

test('headers do not take much more memory than they have bytes', t => {
  const cases = {
    'extra fields without content': { name: 'f{{n}}', data: '', repeat: 60, extra: [{ id: 0x9999, length: 0, data: { repeat: '\0', count: 65528 } }] },
    'long names of short parts': { name: `{{n}}/${'ab/'.repeat(300)}f`, data: '', repeat: 300 },
    'one deep directory': { name: `${'ab/'.repeat(1300)}{{n}}`, data: '', repeat: 700 }
  }
  for (const [what, entry] of Object.entries(cases)) {
    const { used, size } = retained(t, { entries: [entry] })
    const nodes = what === 'long names of short parts' ? 300 * 301 * 500 : 0 // about 500 bytes for each of the directories, which maxEntries limits
    assert.ok(used < 8e6 + 6 * size + nodes, `${what}: ${used} bytes for an archive of ${size}`)
  }
})

test('entries that share a local header are refused before it is read again and again', async t => {
  const zip = write(t, { entries: [{ name: 'a', data: 'x', extra: [{ id: 0x9999, length: 0, data: { repeat: '\0', count: 65528 } }] }, ...many(3000, () => ({ name: 'a', data: 'x', sharesDataOf: 0 }))] })
  const start = process.cpuUsage()
  await assert.rejects(extract(zip, { dir: tempDir(t) }), { code: 'ERR_ZIP_INVALID' })
  const { user, system } = process.cpuUsage(start)
  assert.ok(user + system < 1e6, `${(user + system) / 1000} ms`)
})

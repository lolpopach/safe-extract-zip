'use strict'
// Runs every case in corpus/cases against this library, in this process.
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { test } = require('node:test')
const extract = require('..')
const { loadCases, open } = require('../corpus/sandbox.js')

// Reasons that only show up while data is being written. For every other refusal the destination must be untouched.
const LATE = /on this file system|in the way|Out of bound|announced|checksum|corrupt/

for (const testCase of loadCases()) {
  test(`${testCase.id}: ${testCase.title}`, async t => {
    const sandbox = open(testCase)
    t.after(sandbox.close)
    const before = sandbox.tree()
    const error = await extract(sandbox.zip, { dir: sandbox.dest, ...testCase.options }).then(() => undefined, err => err)

    assert.deepEqual(sandbox.damage(), [])
    if (sandbox.expect() === 'refuse') {
      assert.match(String(error?.code), /^ERR_ZIP_(INVALID|UNSAFE|LIMIT|UNSUPPORTED)$/, String(error?.stack))
      assert.doesNotMatch(error.message, /[\x00-\x1f\x7f]/)
      if (!LATE.test(error.message)) assert.deepEqual(sandbox.tree(), before)
      return
    }
    assert.ifError(error)
    if (testCase.tree) assert.deepEqual(sandbox.tree(), testCase.tree)
    if (process.platform === 'win32') return
    for (const [name, mode] of Object.entries(testCase.modes ?? {})) assert.equal(sandbox.mode(name), mode)
  })
}

test('the runner does not judge an extractor that is not installed', t => {
  const copy = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-'))
  t.after(() => fs.rmSync(copy, { recursive: true, force: true }))
  const corpus = path.join(__dirname, '../corpus')
  fs.cpSync(corpus, copy, { recursive: true, filter: file => file !== path.join(corpus, 'node_modules') })
  const run = spawnSync(process.execPath, [path.join(copy, 'run.js'), '--library', 'extract-zip', '--case', 'path-dotdot', '--json'], { encoding: 'utf8' })
  assert.equal(run.status, 2, run.stdout)
  assert.match(run.stderr, /not installed: extract-zip\. Run: npm ci --prefix corpus/)
})

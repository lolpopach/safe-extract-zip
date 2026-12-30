'use strict'
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { build } = require('../corpus/zip.js')

/** In the long form that the library gets too: a temporary directory on Windows can be C:\Users\RUNNER~1. */
function tempDir (t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'safe-extract-zip-')))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

/** Builds an archive on disk and returns its path. */
function write (t, archive) {
  const file = path.join(tempDir(t), 'test.zip')
  fs.writeFileSync(file, build(archive))
  return file
}

module.exports = { tempDir, write, build }

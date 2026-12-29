'use strict'
// The expectations of extract-zip 2.0.1's own test suite (test/index.js), rewritten for node:test.
// Test names, assertions and expected messages are from extract-zip, Copyright (c) 2014 Max Ogden and
// other contributors, BSD-2-Clause: see THIRD-PARTY-NOTICES.md. Its binary fixtures are rebuilt here
// with the same names, modes and layout instead of being copied.

const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const extract = require('..')
const { tempDir, write } = require('./helpers.js')

const windows = process.platform === 'win32'

const catsZip = { entries: [
  { name: 'cats/', type: 'dir' }, { name: 'cats/gJqEYBs.jpg', data: { hex: 'ffd8ffe000104a464946' } },
  { name: 'cats/orange/', type: 'dir' }, { name: 'cats/orange/oFL6vZs.jpg', data: { hex: 'ffd8ffe1' }, method: 'deflate' },
  { name: 'cats/empty/', type: 'dir' }, { name: 'cats/orange_symlink', type: 'link', target: 'orange' }
] }
// GitHub's archives carry no Unix modes for directories.
const githubZip = { entries: [
  { name: 'extract-zip-master/', type: 'dir', attributes: 16, host: 0 }, { name: 'extract-zip-master/test/', type: 'dir', attributes: 16, host: 0 },
  { name: 'extract-zip-master/test/test.js', data: 'test()\n', attributes: 0, host: 0, method: 'deflate' }
] }
const noPermissionsZip = { entries: [{ name: 'folder/file.txt', data: 'hello', attributes: 0 }] }
const subdirZip = { entries: [{ name: 'foo/bar', data: 'hello' }] }
const symlinkZip = { entries: [
  { name: 'symlink/', type: 'dir' }, { name: 'symlink/foo.txt', data: 'foo' }, { name: 'symlink/foo_symlink.txt', type: 'link', target: 'foo.txt' }
] }
const symlinkDestZip = { entries: [
  { name: 'symlink-dest/', type: 'dir' }, { name: 'symlink-dest/aaa', type: 'link', target: '../../' },
  { name: 'symlink-dest/ccc/', type: 'dir' }, { name: 'symlink-dest/aaa/file.txt', data: 'hello' }
] }

const permissions = file => fs.statSync(file).mode & 0o777

test('files', async t => {
  const dir = tempDir(t)
  await extract(write(t, catsZip), { dir })
  assert.ok(fs.existsSync(path.join(dir, 'cats', 'gJqEYBs.jpg')), 'file created')
})

test('symlinks', async t => {
  const dir = tempDir(t)
  await extract(write(t, catsZip), { dir })
  const symlink = path.join(dir, 'cats', 'orange_symlink')
  assert.ok(fs.lstatSync(symlink).isSymbolicLink(), 'symlink is valid')
  assert.equal(fs.readlinkSync(symlink), 'orange')
})

test('directories', async t => {
  const dir = tempDir(t)
  await extract(write(t, catsZip), { dir })
  assert.notEqual(fs.readdirSync(path.join(dir, 'cats', 'orange')).length, 0, 'directory has files')
  assert.equal(fs.readdirSync(path.join(dir, 'cats', 'empty')).length, 0, 'empty directory has no files')
})

test('verify github zip extraction worked', async t => {
  const dir = tempDir(t)
  await extract(write(t, githubZip), { dir })
  assert.ok(fs.existsSync(path.join(dir, 'extract-zip-master', 'test')), 'folder created')
  if (!windows) assert.equal(permissions(path.join(dir, 'extract-zip-master', 'test')), 0o755)
})

test('opts.onEntry', async t => {
  const actualEntries = []
  await extract(write(t, symlinkZip), { dir: tempDir(t), onEntry: entry => { actualEntries.push(entry.fileName) } })
  assert.deepEqual(actualEntries, ['symlink/', 'symlink/foo.txt', 'symlink/foo_symlink.txt'], 'entries should match')
})

test('relative target directory', async t => {
  await assert.rejects(extract(write(t, catsZip), { dir: './cats' }), { message: 'Target directory is expected to be absolute' })
  assert.ok(!fs.existsSync('./cats'), 'folder not created')
})

test('symlink destination disallowed', async t => {
  await assert.rejects(extract(write(t, symlinkDestZip), { dir: tempDir(t) }), {
    message: /Out of bound symlink target ".*?" found while processing file symlink-dest\/aaa/ // extract-zip got as far as the file behind the link
  })
})

// Different on purpose: extract-zip had already created the folders and the link when it stopped.
test('no file created out of bound', async t => {
  const dir = tempDir(t)
  await assert.rejects(extract(write(t, symlinkDestZip), { dir }))
  assert.deepEqual(fs.readdirSync(dir), [], 'nothing was created')
})

test('defaultDirMode', { skip: windows }, async t => {
  const dir = tempDir(t)
  await extract(write(t, githubZip), { dir, defaultDirMode: 0o700 })
  assert.equal(permissions(path.join(dir, 'extract-zip-master', 'test')), 0o700)
})

test('defaultFileMode not set', { skip: windows }, async t => {
  const dir = tempDir(t)
  await extract(write(t, noPermissionsZip), { dir })
  assert.equal(permissions(path.join(dir, 'folder', 'file.txt')), 0o644)
})

test('defaultFileMode', { skip: windows }, async t => {
  const dir = tempDir(t)
  await extract(write(t, noPermissionsZip), { dir, defaultFileMode: 0o600 })
  assert.equal(permissions(path.join(dir, 'folder', 'file.txt')), 0o600)
})

test('files in subdirs where the subdir does not have its own entry is extracted', async t => {
  const dir = tempDir(t)
  await extract(write(t, subdirZip), { dir })
  assert.ok(fs.existsSync(path.join(dir, 'foo', 'bar')), 'file created')
})

test('extract broken zip', async t => {
  const broken = write(t, noPermissionsZip)
  const bytes = fs.readFileSync(broken)
  bytes[bytes.indexOf('PK\x01\x02')] = 0
  fs.writeFileSync(broken, bytes)
  await assert.rejects(extract(broken, { dir: tempDir(t) }), { message: 'invalid central directory file header signature: 0x2014b00' })
})

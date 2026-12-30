'use strict'
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')
const { test } = require('node:test')
const { pathToFileURL } = require('node:url')
const extract = require('..')
const { splitName, splitTarget } = require('../lib/names.js')
const { tempDir, write, build } = require('./helpers.js')

const windows = process.platform === 'win32'
const file = (name, data = 'hello', rest = {}) => ({ name, data, ...rest })

test('Windows rules, on any system', () => {
  for (const name of ['CON', 'con.txt', 'a/NUL.tar.gz', 'aux', 'COM1', 'lpt9.log', 'com¹', 'CONIN$', 'nul .txt', 'a.', 'a ', 'a. /b', '.. /b', 'ab:c', 'ab::$DATA', 'a?', 'a*b', 'a|b', '<a>', '"a"', 'a\tb']) {
    assert.throws(() => splitName(name, 'win32'), { code: 'ERR_ZIP_UNSAFE' }, name)
    assert.doesNotThrow(() => splitName(name, 'linux'), name)
  }
  for (const name of ['console.log', 'null.txt', 'auxiliary', 'com10', 'com', '.gitignore', 'a..b', '...a']) assert.doesNotThrow(() => splitName(name, 'win32'), name)
  assert.throws(() => splitTarget('a/nul', ['link'], 'win32'), { code: 'ERR_ZIP_UNSAFE' })
})

test('names that leave the destination, on every system', () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    for (const name of ['/a', '\\a', '//server/share/a', '\\\\?\\C:\\a', 'c:a', 'C:/a', '..', '../a', 'a/..', 'a/../../b', 'a\\..\\b', 'a\0b']) {
      assert.throws(() => splitName(name, platform), { code: 'ERR_ZIP_UNSAFE' }, `${platform} ${name}`)
    }
  }
})

test('link targets are resolved by the rules in docs/design.md', () => {
  assert.deepEqual(splitTarget('../b/./c', ['a', 'link'], 'linux'), { base: [], names: ['b', 'c'] })
  assert.deepEqual(splitTarget('../c', ['a', 'b', 'link'], 'linux'), { base: ['a'], names: ['c'] })
  assert.deepEqual(splitTarget('..', ['a', 'link'], 'linux'), { base: [], names: [] })
  for (const target of ['', '..', '../a', '/', '//a', 'a/..', 'a/../../b', './../a', 'a\\b', 'C:x', 'a\0']) {
    assert.throws(() => splitTarget(target, ['link'], 'linux'), { code: 'ERR_ZIP_UNSAFE' }, target)
  }
})

test('an existing file is replaced by a new one, so its other names keep their content', async t => {
  const root = tempDir(t)
  const dir = path.join(root, 'dest')
  fs.mkdirSync(dir)
  fs.writeFileSync(path.join(root, 'outside.txt'), 'original')
  fs.linkSync(path.join(root, 'outside.txt'), path.join(dir, 'notes.txt'))
  await extract(write(t, { entries: [file('notes.txt')] }), { dir })
  assert.equal(fs.readFileSync(path.join(root, 'outside.txt'), 'utf8'), 'original')
  assert.equal(fs.readFileSync(path.join(dir, 'notes.txt'), 'utf8'), 'hello')
})

test('every link stays inside when followed to its end, also with a symlink already in the destination', { skip: windows }, async t => {
  const link = (name, target) => ({ name, type: 'link', target })
  const probe = tempDir(t)
  fs.writeFileSync(path.join(probe, 'a'), '')
  const ignoresCase = fs.existsSync(path.join(probe, 'A'))
  const chains = [
    [link('loop', '.'), link('leak', 'loop/door')],
    [link('leak', 'loop/door'), link('loop', '.')],
    [link('leak', 'loop/door/not-there'), link('loop', '.')],
    [link('leak', 'one/two/door'), link('one', '.'), link('two', 'd'), link('d/door', '../door')],
    ...(ignoresCase ? [[link('leak', 'LOOP/door'), link('loop', '.')]] : [])
  ]
  for (const links of chains) {
    const dir = tempDir(t)
    fs.symlinkSync('..', path.join(dir, 'door'))
    await assert.rejects(extract(write(t, { entries: [file('ok'), ...links] }), { dir }), { code: 'ERR_ZIP_UNSAFE' }, JSON.stringify(links))
    assert.deepEqual(fs.readdirSync(dir).filter(name => name !== 'd').sort(), ['door', 'ok'], 'no link stays')
  }
})

test('links that go round in circles are refused, long chains inside are not', { skip: windows }, async t => {
  const link = (name, target) => ({ name, type: 'link', target })
  const circle = write(t, { entries: [link('a', 'b'), link('b', 'a')] })
  await assert.rejects(extract(circle, { dir: tempDir(t) }), { code: 'ERR_ZIP_UNSAFE' })
  const dir = tempDir(t)
  await extract(write(t, { entries: [file('l0'), ...Array.from({ length: 30 }, (_, n) => link(`l${n + 1}`, `l${n}`))] }), { dir })
  assert.equal(fs.readFileSync(path.join(dir, 'l30'), 'utf8'), 'hello')
})

test('accepts the archive as bytes', async t => {
  const dir = tempDir(t)
  const bytes = build({ entries: [file('a.txt'), file('b.txt', 'x'.repeat(3_000_000), { method: 'deflate' })] })
  // A view into a larger buffer, which is what most of them are.
  const larger = new Uint8Array(bytes.length + 20)
  larger.set(bytes, 7)
  await extract(larger.subarray(7, 7 + bytes.length), { dir })
  assert.equal(fs.readFileSync(path.join(dir, 'a.txt'), 'utf8'), 'hello')
  assert.equal(fs.statSync(path.join(dir, 'b.txt')).size, 3_000_000)
})

test('onEntry sees what yauzl would show', async t => {
  const zip = write(t, { comment: 'c', entries: [file('a.txt', 'hello', { method: 'deflate', mode: '755' }), file('b.txt')] })
  const seen = []
  await extract(zip, { dir: tempDir(t), onEntry: (entry, zipfile) => { seen.push([entry, { ...zipfile }]) } })
  const theirs = []
  const zipfile = await require('yauzl').fromBufferPromise(fs.readFileSync(zip)) // no open file that Windows would keep
  for await (const entry of zipfile.eachEntry()) theirs.push(entry)
  assert.equal(seen.length, 2)
  for (const [index, [entry, { entryCount, entriesRead, comment, fileSize }]] of seen.entries()) {
    for (const key of Object.keys(entry)) assert.deepEqual(entry[key], theirs[index][key], key)
    assert.equal(entry.getLastModDate().getTime(), theirs[index].getLastModDate().getTime())
    assert.deepEqual({ entryCount, entriesRead, comment, fileSize }, { entryCount: 2, entriesRead: index + 1, comment: 'c', fileSize: zipfile.fileSize })
  }
})

test('onEntry can rename an entry and change its mode', async t => {
  const dir = tempDir(t)
  await extract(write(t, { entries: [file('top/a.txt'), file('top/b.txt', 'b', { mode: '444' })] }), {
    dir,
    onEntry (entry) {
      entry.fileName = entry.fileName.replace('top/', 'renamed/')
      entry.externalFileAttributes = (0o100600 << 16) >>> 0
    }
  })
  assert.deepEqual(fs.readdirSync(path.join(dir, 'renamed')), ['a.txt', 'b.txt'])
  assert.deepEqual(fs.readdirSync(dir), ['renamed'])
  if (!windows) assert.equal(fs.statSync(path.join(dir, 'renamed/b.txt')).mode & 0o777, 0o600)
})

test('changes made by onEntry are checked like the archive itself', async t => {
  const entries = [file('a.txt'), file('b.txt', '../../outside')]
  const attempts = {
    'climbing name': entry => { entry.fileName = '../' + entry.fileName },
    'backslashes': entry => { entry.fileName = '..\\' + entry.fileName },
    'taken name': entry => { entry.fileName = 'a.txt' },
    'file turned into a link': entry => { entry.externalFileAttributes = (0o120777 << 16) >>> 0 }
  }
  for (const [what, onEntry] of Object.entries(attempts)) {
    const root = tempDir(t)
    await assert.rejects(extract(write(t, { entries }), { dir: path.join(root, 'dest'), onEntry: entry => { if (entry.fileName === 'b.txt') onEntry(entry) } }), { code: 'ERR_ZIP_UNSAFE' }, what)
    assert.deepEqual(fs.readdirSync(root), ['dest'])
    assert.deepEqual(fs.readdirSync(path.join(root, 'dest')), ['a.txt'])
  }
})

test('changing an entry after its turn in onEntry has no effect', { skip: windows }, async t => {
  const link = { name: 'l', type: 'link', target: 'a' }
  const root = tempDir(t)
  const dir = path.join(root, 'dest')
  fs.mkdirSync(dir)
  fs.mkdirSync(path.join(root, 'outside'))
  fs.symlinkSync('../outside', path.join(dir, 'door'))
  const kept = {}
  await extract(write(t, { entries: [link, file('a'), file('z')] }), { dir, onEntry (entry) { kept[entry.fileName] = entry; if (entry.fileName === 'z') kept.l.fileName = 'door/l' } })
  assert.deepEqual(fs.readdirSync(path.join(root, 'outside')), [])
  assert.equal(fs.readlinkSync(path.join(dir, 'l')), 'a')
})

/** Changes functions of node:fs/promises, which the library calls through the same object, until the test ends. */
function patch (t, changes) {
  const promises = require('node:fs/promises')
  const original = { ...promises }
  t.after(() => Object.assign(promises, original))
  for (const [name, change] of Object.entries(changes)) promises[name] = change(original[name])
}

test('cleaning up goes on when one step fails, and the first problem is the one reported', async t => {
  const dir = tempDir(t)
  let closed = 0
  patch(t, {
    unlink: unlink => async at => {
      if (at === path.join(dir, 'a')) throw new Error('unlink failed')
      return unlink(at)
    },
    open: open => async (...args) => {
      const handle = await open(...args)
      const close = handle.close.bind(handle)
      handle.close = async () => { await close(); closed++; throw new Error('close failed') }
      return handle
    }
  })
  fs.symlinkSync('..', path.join(dir, 'door'))
  const link = (name, target) => ({ name, type: 'link', target })
  await assert.rejects(extract(write(t, { entries: [link('a', 'ok'), link('escape', 'door'), link('last', 'ok')] }), { dir }), { code: 'ERR_ZIP_UNSAFE' })
  assert.deepEqual(fs.readdirSync(dir), ['a', 'door'])

  const wrong = { crc: 1 }
  await assert.rejects(extract(write(t, { entries: [file('bad', 'x', { local: wrong, central: wrong })] }), { dir }), { code: 'ERR_ZIP_INVALID' })
  // Some file systems report a full disk only when a file is closed.
  await assert.rejects(extract(write(t, { entries: [file('good')] }), { dir }), { message: 'close failed' })
  assert.deepEqual(fs.readdirSync(dir), ['a', 'door'])
  assert.ok(closed >= 5)
  await extract(write(t, { entries: [file('sub/', '')] }), { dir }) // only the archive, which was read completely
})

test('a link that could not be looked at after it was made is removed', async t => {
  const dir = tempDir(t)
  let made = false
  patch(t, {
    symlink: symlink => async (target, at) => { await symlink(target, at); if (path.basename(at) === 'escape') made = true },
    lstat: lstat => async (...args) => { if (made) throw new Error('lstat failed'); return lstat(...args) }
  })
  fs.symlinkSync('..', path.join(dir, 'door'))
  await assert.rejects(extract(write(t, { entries: [{ name: 'escape', type: 'link', target: 'door' }] }), { dir }), { message: 'lstat failed' })
  assert.deepEqual(fs.readdirSync(dir), ['door'])
})

test('cleaning up leaves what something else put in the place', async t => {
  const dir = tempDir(t)
  const at = name => path.join(dir, name)
  const other = path.join(tempDir(t), 'moved')
  patch(t, {
    open: open => async (target, ...rest) => {
      const handle = await open(target, ...rest)
      if (target === at('file')) {
        fs.renameSync(target, other) // older Node versions on Windows keep the name of a deleted file until it is closed
        fs.writeFileSync(target, 'not ours')
      }
      return handle
    },
    symlink: symlink => async (target, name) => {
      await symlink(target, name)
      if (name === at('escape')) {
        fs.unlinkSync(at('link')) // not moved: Linux gives the freed inode number to the next file
        fs.writeFileSync(at('link'), 'not ours')
      }
    }
  })
  const wrong = { crc: 1 }
  await assert.rejects(extract(write(t, { entries: [file('file', 'x', { local: wrong, central: wrong })] }), { dir }), { code: 'ERR_ZIP_INVALID' })
  fs.symlinkSync('..', at('door'))
  const link = (name, target) => ({ name, type: 'link', target })
  await assert.rejects(extract(write(t, { entries: [link('link', 'x'), link('escape', 'door')] }), { dir }), { code: 'ERR_ZIP_UNSAFE' })
  assert.deepEqual(fs.readdirSync(dir), ['door', 'file', 'link'])
  for (const name of ['file', 'link']) assert.equal(fs.readFileSync(at(name), 'utf8'), 'not ours')
})

test('every option is read once, before anything else happens', async t => {
  const dir = tempDir(t)
  const read = {}
  const values = { dir, maxEntries: 5, maxSize: 100, maxRatio: 5, defaultFileMode: 0o600, defaultDirMode: 0o700, signal: undefined, onEntry: undefined }
  const options = Object.defineProperties({}, Object.fromEntries(Object.entries(values).map(([name, value]) => [name, { get () { read[name] = (read[name] ?? 0) + 1; return value } }])))
  const done = extract(write(t, { entries: [file('a'), file('d/b')] }), options)
  assert.deepEqual(read, Object.fromEntries(Object.keys(values).map(name => [name, 1])))
  await done
  assert.deepEqual(Object.values(read), Object.values(read).map(() => 1))
})

test('properties added to Object.prototype do not change the checks', t => {
  const outside = tempDir(t)
  const script = `const [library, zip, dir] = process.argv.slice(1)
    const extract = require(library)
    Object.assign(Object.prototype, { made: true, end: { hops: 1 }, children: new Map(), mode: 0o777, claims: 1, ino: 5n, zip64: Buffer.alloc(24), unicodeName: Buffer.alloc(9) })
    extract(zip, { dir }).then(() => console.log('extracted'), err => console.log(err.code))`
  const run = (entries, dir) => execFileSync(process.execPath, ['-e', script, path.join(__dirname, '..'), write(t, { entries }), dir], { encoding: 'utf8' }).trim()
  for (const entry of [file('door/a'), { name: 'l', type: 'link', target: 'door/a' }]) {
    const dir = tempDir(t)
    fs.symlinkSync(outside, path.join(dir, 'door'))
    assert.equal(run([entry], dir), 'ERR_ZIP_UNSAFE')
    assert.deepEqual(fs.readdirSync(dir), ['door'])
  }
  assert.deepEqual(fs.readdirSync(outside), [])
  assert.equal(run([file('a/b')], tempDir(t)), 'extracted')
})

test('an async onEntry is waited for', async t => {
  const dir = tempDir(t)
  const pause = () => new Promise(resolve => { setImmediate(resolve) })
  await extract(write(t, { entries: [file('a'), file('b')] }), { dir, async onEntry (entry) { await pause(); entry.fileName += '.txt' } })
  assert.deepEqual(fs.readdirSync(dir), ['a.txt', 'b.txt'])
  const stop = new Error('stop')
  await assert.rejects(extract(write(t, { entries: [file('c')] }), { dir, async onEntry () { await pause(); throw stop } }), err => err === stop)
  const controller = new AbortController()
  await assert.rejects(extract(write(t, { entries: [file('c')] }), { dir, signal: controller.signal, async onEntry () { await pause(); controller.abort() } }), { name: 'AbortError' })
  assert.deepEqual(fs.readdirSync(dir), ['a.txt', 'b.txt'])
})

test('a link target is decoded as a whole, however its bytes are packed', { skip: windows }, async t => {
  const target = Buffer.from('n\u00e9')
  const block = (bytes, last) => Buffer.concat([Buffer.from([last, bytes.length, 0, 255 - bytes.length, 255]), bytes])
  // More than 1 MiB of empty blocks between the two bytes of the last letter, so that they arrive separately.
  const packed = Buffer.concat([block(target.subarray(0, 2), 0), Buffer.concat(Array(250_000).fill(block(Buffer.alloc(0), 0))), block(target.subarray(2), 1)])
  const truth = { crc: require('node:zlib').crc32(target), size: target.length }
  const dir = tempDir(t)
  await extract(write(t, { entries: [{ name: 'l', type: 'link', target: { hex: packed.toString('hex') }, method: 8, local: truth, central: truth }] }), { dir })
  assert.equal(fs.readlinkSync(path.join(dir, 'l')), 'n\u00e9')
})

test('onEntry can move a file to the place of its own directory', async t => {
  const dir = tempDir(t)
  await extract(write(t, { entries: [file('a/b'), file('c/'), file('d/e/f'), file('d/g')] }), {
    dir,
    onEntry (entry) { entry.fileName = { 'a/b': 'a', 'c/': 'h/', 'd/e/f': 'd/e', 'd/g': 'c' }[entry.fileName] }
  })
  assert.deepEqual(fs.readdirSync(dir, { recursive: true }).sort(), ['a', 'c', 'd', path.join('d', 'e'), 'h'])
  await assert.rejects(extract(write(t, { entries: [file('a/b'), file('a/c')] }), { dir: tempDir(t), onEntry (entry) { entry.fileName = 'a' } }), { code: 'ERR_ZIP_UNSAFE' })
})

test('entriesRead counts entries that are skipped', async t => {
  const seen = []
  await extract(write(t, { entries: [file('__MACOSX/._a'), file('a'), file('__MACOSX/._b'), file('b')] }), { dir: tempDir(t), onEntry: (entry, zipfile) => { seen.push(`${entry.fileName} ${zipfile.entriesRead}/${zipfile.entryCount}`) } })
  assert.deepEqual(seen, ['a 2/4', 'b 4/4'])
})

test('without permission to create symlinks nothing is written', async t => {
  const promises = require('node:fs/promises')
  const { symlink } = promises
  t.after(() => { promises.symlink = symlink })
  promises.symlink = async () => { throw Object.assign(new Error('EPERM: operation not permitted, symlink'), { code: 'EPERM' }) }
  const dir = tempDir(t)
  await assert.rejects(extract(write(t, { entries: [file('a'), { name: 'l', type: 'link', target: 'a' }] }), { dir }), { code: 'EPERM' })
  assert.deepEqual(fs.readdirSync(dir), [])
})

test('without inode numbers it still extracts, but refuses links that lead through links', async t => {
  const promises = require('node:fs/promises')
  const { lstat } = promises
  t.after(() => { promises.lstat = lstat })
  promises.lstat = async (...args) => Object.defineProperty(await lstat(...args), 'ino', { value: 0n })
  const link = (name, target) => ({ name, type: 'link', target })
  const dir = tempDir(t)
  await extract(write(t, { entries: [file('d/a'), link('l', 'd/a')] }), { dir })
  await extract(write(t, { entries: [file('d/a', 'new'), link('l', 'd')] }), { dir })
  assert.equal(fs.readFileSync(path.join(dir, 'l/a'), 'utf8'), 'new')
  await assert.rejects(extract(write(t, { entries: [link('l', 'd'), link('m', 'l')] }), { dir }), { code: 'ERR_ZIP_UNSAFE' })
})

test('nothing is opened or created where something exists already', async t => {
  // Windows has no O_NOFOLLOW, so looking first is what counts there.
  const promises = require('node:fs/promises')
  const { open, mkdir } = promises
  t.after(() => Object.assign(promises, { open, mkdir }))
  const dir = tempDir(t)
  let checked = 0
  const check = original => async (target, ...rest) => {
    if (String(target).startsWith(dir + path.sep)) {
      assert.equal(fs.lstatSync(target, { throwIfNoEntry: false }), undefined, `${target} was still there`)
      checked++
    }
    return original(target, ...rest)
  }
  Object.assign(promises, { open: check(open), mkdir: check(mkdir) })
  fs.symlinkSync('../missing', path.join(dir, 'file'))
  fs.symlinkSync('../missing', path.join(dir, 'parent'))
  fs.mkdirSync(path.join(dir, 'old'))
  await extract(write(t, { entries: [file('file'), file('old/a'), file('new/a')] }), { dir })
  await assert.rejects(extract(write(t, { entries: [file('parent/a')] }), { dir }), { code: 'ERR_ZIP_UNSAFE' })
  assert.equal(checked, 4) // three files and one new directory
})

test('an error thrown by onEntry stops the extraction and is passed on', async t => {
  const dir = tempDir(t)
  const stop = new Error('stop')
  await assert.rejects(extract(write(t, { entries: [file('a.txt'), file('b.txt')] }), { dir, onEntry (entry) { if (entry.fileName === 'b.txt') throw stop } }), err => err === stop)
  assert.deepEqual(fs.readdirSync(dir), ['a.txt'])
})

test('a file that fails half way is removed, finished ones stay', async t => {
  const dir = tempDir(t)
  const damaged = { crc: 1 }
  for (const size of [10, 5_000_000]) {
    await assert.rejects(extract(write(t, { entries: [file('good.txt'), file('bad.txt', 'x'.repeat(size), { method: 'deflate', local: damaged, central: damaged })] }), { dir }), { code: 'ERR_ZIP_INVALID' })
    assert.deepEqual(fs.readdirSync(dir), ['good.txt'])
  }
})

test('signal', async t => {
  const zip = write(t, { entries: [file('a.txt'), file('big.bin', 'x'.repeat(20_000_000))] })
  const dir = path.join(tempDir(t), 'dest')
  await assert.rejects(extract(zip, { dir, signal: AbortSignal.abort() }), { name: 'AbortError' })
  assert.ok(!fs.existsSync(dir))
  const controller = new AbortController()
  await assert.rejects(extract(zip, { dir, signal: controller.signal, onEntry (entry) { if (entry.fileName === 'big.bin') setImmediate(() => controller.abort()) } }), { name: 'AbortError' })
  assert.deepEqual(fs.readdirSync(dir), ['a.txt'])
})

test('an aborted signal comes first, and stops the reading of headers', async t => {
  await assert.rejects(extract(Buffer.from('not a zip'), { dir: tempDir(t), signal: AbortSignal.abort() }), { name: 'AbortError' })
  for (const type of ['file', 'link']) {
    const zip = build({ entries: [{ name: '{{n}}', type, data: '', target: 'x', repeat: 30_000 }] })
    const dir = path.join(tempDir(t), 'dest')
    const start = performance.now()
    await assert.rejects(extract(zip, { dir, signal: AbortSignal.timeout(1) }), { name: 'TimeoutError' })
    assert.ok(!fs.existsSync(dir), `${type}: stopped after ${performance.now() - start} ms, too late`)
  }
})

test('limits', async t => {
  const zip = write(t, { entries: [file('a/b/c.txt', 'x'.repeat(100))] })
  const run = options => extract(zip, { dir: tempDir(t), ...options })
  await run({ maxEntries: 3, maxSize: 100, maxRatio: 0 }) // the ratio only counts above 256 MiB
  await run({ maxEntries: Infinity, maxSize: Infinity, maxRatio: Infinity })
  await assert.rejects(run({ maxEntries: 2 }), { code: 'ERR_ZIP_LIMIT' })
  await assert.rejects(run({ maxSize: 99 }), { code: 'ERR_ZIP_LIMIT' })
  for (const value of [NaN, -1, '100', null]) await assert.rejects(run({ maxSize: value }), TypeError)
  const lie = { size: 300 * 1024 * 1024 }
  await assert.rejects(extract(write(t, { entries: [file('a', 'x', { method: 'deflate', local: lie, central: lie })] }), { dir: tempDir(t) }), { code: 'ERR_ZIP_LIMIT', message: /maxRatio/ })
})

test('a missing archive is the usual ENOENT, and no directory is created', async t => {
  const dir = path.join(tempDir(t), 'dest')
  await assert.rejects(extract(path.join(dir, 'missing.zip'), { dir }), { code: 'ENOENT' })
  assert.ok(!fs.existsSync(dir))
})

test('does not change the options object, and works through a symlinked destination', { skip: windows }, async t => {
  const root = tempDir(t)
  fs.mkdirSync(path.join(root, 'real'))
  fs.symlinkSync('real', path.join(root, 'alias'))
  const options = Object.freeze({ dir: path.join(root, 'alias') })
  await extract(write(t, { entries: [file('a.txt')] }), options)
  assert.deepEqual(fs.readdirSync(path.join(root, 'real')), ['a.txt'])
})

// extract-zip issue #154: on Node 24.16 to 24.17 and 26.1 to at least 26.15 the process ends with exit code 0 in the middle of a large entry.
test('settles for large deflated and stored entries, in a process that has nothing else to do', async t => {
  const noise = Buffer.alloc(1024 * 1024, 0).map((_, index) => (index * index) >> 5).toString('latin1')
  const zip = write(t, { entries: [file('deflated.bin', { repeat: noise, count: 40 }, { method: 'deflate' }), file('stored.bin', { repeat: noise, count: 20 })] })
  const script = 'require(process.argv[1])(process.argv[2],{dir:process.argv[3]}).then(()=>process.stdout.write("settled"))'
  assert.equal(execFileSync(process.execPath, ['-e', script, path.join(__dirname, '..'), zip, tempDir(t)], { encoding: 'utf8' }), 'settled')
})

test('import styles', async t => {
  assert.equal((await import(pathToFileURL(path.join(__dirname, '../index.js')))).default, extract)
  assert.equal(typeof extract, 'function')
})

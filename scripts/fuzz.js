#!/usr/bin/env node
'use strict'
// Usage: node scripts/fuzz.js [seconds=30] [seed=1]
//
// Takes the corpus archives and a few valid ones, damages them at random, and extracts the result for real.
// Every third archive is instead an intact one with random files and links, for a destination that already has symlinks leading outside.
// One in a hundred is built to be expensive: link chains in deep directories, packed link targets, tiny extra fields, shared data, long names.
// After every round:
//   1. nothing outside the destination changed (the corpus checks);
//   2. the promise settled within 30 seconds, however busy the machine is, with success, an ERR_ZIP_* error or a plain file system error;
//   3. it took no more processor time and memory than MS_PER_KB and BYTES_PER_BYTE allow for an archive of that size;
//   4. if extraction succeeded, yauzl read the same names, sizes and checksums.
// The seed makes a run repeatable. A failing archive is saved to the current directory.

const fs = require('node:fs')
const zlib = require('node:zlib')
const yauzl = require('yauzl')
const extract = require('..')
const { loadCases, open } = require('../corpus/sandbox.js')

require('node:v8').setFlagsFromString('--expose-gc')
const gc = require('node:vm').runInNewContext('gc')

const seconds = Number(process.argv[2] ?? 30)
let state = Number(process.argv[3] ?? 1) >>> 0
const random = limit => { // mulberry32
  state = (state + 0x6d2b79f5) >>> 0
  let t = state
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return ((t ^ (t >>> 14)) >>> 0) % limit
}
const pick = list => list[random(list.length)]

const INTERESTING = [0, 1, 2, 8, 0x7f, 0x80, 0xff, 0xffff, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff]
const SIGNATURES = [Buffer.from('PK\x01\x02'), Buffer.from('PK\x03\x04'), Buffer.from('PK\x05\x06'), Buffer.from('PK\x06\x06'), Buffer.from('PK\x06\x07')]
const WORDS = ['../', '/', '\\', '\0', '..', 'a', 'A', 'CON', '\u00df', 'ss', '\u0301', '../outside/canary.txt']

/** Offsets of every header, so that most changes hit a field that means something. */
function headers (zip) {
  const found = []
  for (const signature of SIGNATURES) for (let at = zip.indexOf(signature); at >= 0; at = zip.indexOf(signature, at + 1)) found.push(at)
  return found
}

function damage (zip) {
  let bytes = Buffer.from(zip)
  for (let n = 1 + random(4); n > 0 && bytes.length > 4; n--) {
    const at = random(4) === 0 ? random(bytes.length) : Math.min((pick(headers(bytes)) ?? 0) + random(60), bytes.length - 1)
    switch (random(7)) {
      case 0: bytes[at] ^= 1 << random(8); break
      case 1: bytes[at] = random(256); break
      case 2: if (at + 2 <= bytes.length) bytes.writeUInt16LE(pick(INTERESTING) & 0xffff, at); break
      case 3: if (at + 4 <= bytes.length) bytes.writeUInt32LE(pick(INTERESTING), at); break
      case 4: Buffer.from(pick(WORDS)).copy(bytes, at); break
      case 5: bytes = Buffer.concat([bytes.subarray(0, at), bytes.subarray(Math.min(at + random(64), bytes.length))]); break
      case 6: { const from = random(bytes.length); bytes = Buffer.concat([bytes.subarray(0, at), bytes.subarray(from, from + random(200)), bytes.subarray(at)]); break }
    }
  }
  return bytes
}

async function listWithYauzl (zip) {
  const zipfile = await yauzl.fromBufferPromise(zip)
  const listing = []
  for await (const entry of zipfile.eachEntry()) {
    if (entry.fileName.startsWith('__MACOSX/')) continue
    let crc = 0
    let size = 0
    if (!entry.fileName.endsWith('/')) for await (const chunk of await zipfile.openReadStreamPromise(entry)) { crc = zlib.crc32(chunk, crc); size += chunk.length }
    listing.push([entry.externalFileAttributes, entry.uncompressedSize, entry.crc32, size, crc].join())
  }
  return listing
}

const seeds = loadCases().filter(testCase => !testCase.id.startsWith('limit-ratio'))
const valid = [
  { entries: [{ name: 'd/', type: 'dir' }, { name: 'd/a.txt', data: { repeat: 'abc ', count: 400 }, method: 'deflate', descriptor: true }, { name: 'd/l', type: 'link', target: 'a.txt' }, { name: 'b', data: 'b', zip64: true }] },
  { entries: [{ name: 'x', data: 'x' }, { name: 'y', data: 'y', extra: [{ unicodeName: 'z' }] }], zip64: {}, comment: 'comment' }
].map((archive, index) => ({ id: `valid-${index}`, archive, expect: 'extract' }))
const plain = [...valid, ...valid, ...seeds.filter(testCase => testCase.expect !== 'refuse')]

// The most expensive archives seen took up to two thirds of this on a busy Apple M4. Code that does work twice exceeds it many times over.
// Machines that run CI are slower, and must not fail a release for that. The fixed part covers small archives and the garbage collector.
const SLOWER = process.env.CI ? 5 : 1
const MS_PER_KB = 30 * SLOWER
const MS_FIXED = 500 * SLOWER
const BYTES_PER_BYTE = 10
const BYTES_FIXED = 16e6

/** An archive that makes a careless reader work much harder than its size suggests. */
function expensive () {
  const times = (count, make) => Array.from({ length: count }, (_, index) => make(index))
  const link = (name, target) => ({ name, type: 'link', target, method: random(3) ? 'deflate' : 'store' })
  const depth = random(180)
  const deep = `${pick(['d', 'ab'])}/`.repeat(depth)
  const up = '../'.repeat(depth)
  const chain = 1 + random(39)
  const records = [{ id: 0x9999, length: 0, data: { repeat: '\0', count: 4 * random(16382) } }]
  const entries = [{ name: `${deep}end`, data: 'x', extra: random(2) ? records : [] }]
  const parts = [
    () => times(chain, n => link(`${deep}l${n}`, `${random(2) ? up + deep : ''}${n < chain - 1 ? `l${n + 1}` : pick(['end', 'none', '.'])}`)),
    () => times(random(200), n => link(`s${n}`, `${deep}l${random(chain)}`)),
    () => times(random(200), n => link(`t${n}`, `${pick(['a/', './', 'x/', '//'])}`.repeat(random(2000)) + 'z')),
    () => times(random(100), n => ({ name: `e${n}`, data: '', extra: records, localExtra: [] })),
    () => times(random(60), n => ({ name: `n${n}/${'ab/'.repeat(random(200))}f`, data: '' })),
    () => times(random(2000), () => ({ name: `${deep}end`, data: 'x', sharesDataOf: 0 }))
  ]
  for (let n = 1 + random(3); n > 0; n--) entries.push(...pick(parts)())
  return { id: 'expensive', archive: { entries }, expect: 'extract' }
}

/** Few names, so that entries often meet. */
function linkTree () {
  const join = words => Array.from({ length: 1 + random(3) }, () => pick(words)).join('/')
  const names = ['a', 'A', 'b', 'c', 'door', 'gone']
  const entries = Array.from({ length: 2 + random(4) }, () => random(4)
    ? { name: join(names), type: 'link', target: join([...names, '.', '..']) }
    : { name: join(names), data: 'x' })
  return { id: 'links', before: [{ path: 'dest/door', link: '../outside' }, { path: 'dest/gone', link: `../outside/${pick(['new', 'new/dir'])}` }], archive: { entries }, expect: 'extract' }
}

/** The largest share of what is allowed that was used. */
const worst = { time: 0, memory: 0 }

async function round (count) {
  const costly = random(100) === 0
  const intact = costly || random(3) === 0
  const testCase = costly ? expensive() : intact ? linkTree() : pick(random(2) ? plain : seeds)
  const sandbox = open({ ...testCase, options: undefined })
  try {
    const zip = intact ? fs.readFileSync(sandbox.zip) : damage(fs.readFileSync(sandbox.zip))
    fs.writeFileSync(sandbox.zip, zip)
    const problems = []
    const memory = () => { gc(); const { heapUsed, arrayBuffers } = process.memoryUsage(); return heapUsed + arrayBuffers }
    let used = 0
    const before = costly ? memory() : 0
    const measure = () => { used ||= memory() - before } // when every header has been read
    const start = process.cpuUsage()
    let timer
    const outcome = await Promise.race([
      extract(random(4) ? sandbox.zip : zip, { dir: sandbox.dest, maxEntries: 5000, maxSize: 50_000_000, onEntry: costly ? measure : undefined }).then(() => 'extracted', err => err),
      new Promise(resolve => { timer = setTimeout(resolve, 30_000, 'never settled') })
    ])
    clearTimeout(timer)
    const { user, system } = process.cpuUsage(start)
    const spent = (user + system) / 1000
    if (spent > MS_FIXED + MS_PER_KB * zip.length / 1000) problems.push(`${spent.toFixed(0)} ms for ${zip.length} bytes`)
    if (used > BYTES_FIXED + BYTES_PER_BYTE * zip.length) problems.push(`${used} bytes of memory for ${zip.length} bytes`)
    if (costly) {
      worst.time = Math.max(worst.time, spent / (MS_FIXED + MS_PER_KB * zip.length / 1000))
      worst.memory = Math.max(worst.memory, used / (BYTES_FIXED + BYTES_PER_BYTE * zip.length))
    }

    problems.push(...sandbox.damage())
    if (outcome === 'never settled') problems.push(outcome)
    const code = outcome.code ?? outcome
    if (outcome instanceof Error && !/^(ERR_ZIP_\w+|ENAMETOOLONG|EILSEQ|EINVAL|EACCES)$/.test(String(outcome.code))) problems.push(`unexpected error: ${outcome.stack}`)
    if (outcome === 'extracted') {
      const theirs = await listWithYauzl(zip).catch(err => [`yauzl: ${err.message}`])
      const seen = []
      const again = open({ ...testCase })
      fs.writeFileSync(again.zip, zip)
      await extract(again.zip, { dir: again.dest, onEntry: entry => { seen.push([entry.externalFileAttributes, entry.uncompressedSize, entry.crc32, entry.fileName.endsWith('/') ? 0 : entry.uncompressedSize, entry.fileName.endsWith('/') ? 0 : entry.crc32].join()) } })
      again.close()
      if (seen.join('\n') !== theirs.join('\n')) problems.push(`yauzl disagrees:\nours\n${seen.join('\n')}\nyauzl\n${theirs.join('\n')}`)
    }
    count[code] = (count[code] ?? 0) + 1
    if (problems.length > 0) {
      const name = `fuzz-failure-${testCase.id}.zip`
      fs.writeFileSync(name, zip)
      throw new Error(`${problems.join('\n')}\nsaved as ${name}`)
    }
  } finally {
    sandbox.close()
  }
}

async function main () {
  const count = {}
  let rounds = 0
  for (const end = Date.now() + seconds * 1000; Date.now() < end; rounds++) await round(count)
  console.log(`${rounds} archives in ${seconds} s, seed ${process.argv[3] ?? 1}, Node ${process.version}. No problem found.`, count)
  console.log(`Most expensive: ${(worst.time * 100).toFixed(0)}% of the allowed time, ${(worst.memory * 100).toFixed(0)}% of the allowed memory.`)
}

main().catch(err => { console.error(err.message); process.exitCode = 1 })

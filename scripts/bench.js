#!/usr/bin/env node
'use strict'
// Usage: node scripts/bench.js <archive.zip> [runs=5]
// Extracts the same archive with both libraries in turn, each run in a new process and a new directory. Prints medians.
// Needs extract-zip: npm ci --prefix corpus --ignore-scripts. Use a Node version where extract-zip works (not 24.16, 24.17 or 26).

const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const [, , zip, runs = 5] = process.argv
if (!zip) { console.error('Usage: node scripts/bench.js <archive.zip> [runs=5]'); process.exit(2) }

const LIBRARIES = { 'extract-zip': path.join(__dirname, '../corpus/node_modules/extract-zip'), 'safe-extract-zip': path.join(__dirname, '..') }
const CHILD = `
const [, library, zip, dir] = process.argv
const extract = require(library)
const start = process.hrtime.bigint()
let done = false
process.on('exit', () => { if (!done) process.exitCode = 7 })
extract(zip, { dir }).then(() => { done = true; console.log(JSON.stringify([Number(process.hrtime.bigint() - start) / 1e6, process.resourceUsage().maxRSS / 1024])) })`

const samples = Object.fromEntries(Object.keys(LIBRARIES).map(name => [name, []]))
for (let run = -1; run < Number(runs); run++) { // run -1 only warms the file cache
  const names = Object.keys(LIBRARIES)
  for (const name of run % 2 ? names : names.reverse()) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-'))
    try {
      const sample = JSON.parse(execFileSync(process.execPath, ['-e', CHILD, LIBRARIES[name], path.resolve(zip), dir], { encoding: 'utf8' }))
      if (run >= 0) samples[name].push(sample)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
}
const median = list => list.sort((a, b) => a - b)[Math.floor(list.length / 2)]
console.log(`${path.basename(zip)}, ${(fs.statSync(zip).size / 1e6).toFixed(0)} MB, ${runs} runs each, Node ${process.version}, ${os.cpus()[0].model}`)
for (const [name, list] of Object.entries(samples)) {
  const times = list.map(sample => sample[0])
  console.log(`${name.padEnd(17)} median ${median(times).toFixed(0)} ms (${Math.min(...times).toFixed(0)}-${Math.max(...times).toFixed(0)}), peak memory ${median(list.map(sample => sample[1])).toFixed(0)} MB`)
}

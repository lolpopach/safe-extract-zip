'use strict'
// Runs one extractor on one archive. Started by run.js in its own process, because some extractors hang or crash.
const libraries = require('./libraries.js')

const [, , library, zip, dest, options] = process.argv
let settled = false
process.on('exit', code => { if (!settled && code === 0) process.exitCode = 7 }) // the event loop ran dry: the promise never settled
Promise.resolve().then(() => libraries[library].extract(zip, dest, JSON.parse(options))).then(
  () => { settled = true; process.stdout.write('extracted') },
  err => { settled = true; process.stdout.write(`refused ${String(err?.message ?? err).slice(0, 300)}`) }
)

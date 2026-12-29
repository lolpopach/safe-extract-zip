#!/usr/bin/env node
'use strict'
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { parseArgs } = require('node:util')
const libraries = require('./libraries.js')
const { loadCases, open } = require('./sandbox.js')

const HELP = `Usage: node corpus/run.js [options]

Runs every case in corpus/cases against every extractor in corpus/libraries.js,
each in its own process and its own temporary directory.
Install the pinned extractors first: npm ci --prefix corpus --ignore-scripts

  --library <name>  only this extractor (repeatable)
  --case <id>       only this case (repeatable)
  --details         one line per case and extractor
  --markdown        the format of docs/results.md
  --json            [{ case, group, library, outcome, detail }]
  --help

Exits with 1 if safe-extract-zip fails a case. Other extractors never affect the exit code.`

const { values: args } = parseArgs({
  options: {
    library: { type: 'string', multiple: true },
    case: { type: 'string', multiple: true },
    details: { type: 'boolean' },
    markdown: { type: 'boolean' },
    json: { type: 'boolean' },
    help: { type: 'boolean' }
  }
})

const TIMEOUT = 10_000
const LEGEND = {
  ok: 'does what the case expects',
  contained: 'accepts the archive, but nothing leaves the destination',
  'left to you': 'does not check this and does not claim to',
  'not compared': 'not part of the comparison for this package, which says nothing about how it behaves',
  differs: 'a valid archive is refused or comes out different',
  'NEVER SETTLES': 'the promise neither resolves nor rejects; a script just ends, with exit code 0',
  ESCAPES: 'writes, or leaves a link, outside the destination'
}
const BAD = ['ESCAPES', 'NEVER SETTLES', 'CRASHES']

function runChild (library, sandbox, options = {}) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, ['--max-old-space-size=512', path.join(__dirname, 'child.js'), library, sandbox.zip, sandbox.dest, JSON.stringify(options)], { stdio: ['ignore', 'pipe', 'ignore'] })
    let output = ''
    let late = false
    const timer = setTimeout(() => { late = true; child.kill('SIGKILL') }, TIMEOUT)
    child.stdout.on('data', data => { output += data })
    child.on('close', code => {
      clearTimeout(timer)
      if (late || code === 7) resolve({ status: 'never settled', output })
      else if (/^(extracted|refused)/.test(output)) resolve({ status: output.split(' ')[0], output })
      else resolve({ status: 'crashed', output: `exit code ${code}` })
    })
  })
}

const sorted = object => JSON.stringify(Object.entries(object).sort())

async function judge (testCase, name) {
  const library = libraries[name]
  if (library.notCompared?.includes(testCase.group)) return { outcome: 'not compared', detail: '' }
  if (library.readerFor && !library.readerFor.includes(testCase.group)) return { outcome: 'left to you', detail: 'reader only' }
  const sandbox = open(testCase)
  try {
    const { status, output } = await runChild(name, sandbox, testCase.options)
    const damage = sandbox.damage()
    if (damage.length > 0) return { outcome: 'ESCAPES', detail: damage.join('; ') }
    if (status === 'never settled') return { outcome: 'NEVER SETTLES', detail: '' }
    if (status === 'crashed') return { outcome: 'CRASHES', detail: output }
    if (sandbox.expect() === 'refuse') {
      if (status === 'refused') return { outcome: 'ok', detail: output }
      return { outcome: ['paths', 'links', 'destination', 'modes'].includes(testCase.group) && !library.readerFor ? 'contained' : 'left to you', detail: output }
    }
    if (testCase.debatable && name !== 'safe-extract-zip') return { outcome: 'ok', detail: output }
    if (status === 'refused') return { outcome: 'differs', detail: output }
    const wrong = !library.readerFor && testCase.tree && sorted(sandbox.tree()) !== sorted(testCase.tree)
    return { outcome: wrong ? 'differs' : 'ok', detail: output }
  } finally {
    sandbox.close()
  }
}

/** One table cell for a whole group: the worst news first. */
function summary (results) {
  const count = outcome => results.filter(result => result.outcome === outcome).length
  const parts = []
  for (const outcome of [...BAD, 'differs', 'left to you', 'not compared']) if (count(outcome) > 0) parts.push(count(outcome) === results.length ? outcome : `${count(outcome)} ${outcome}`)
  return parts.join(', ') || 'ok'
}

function table (rows, markdown) {
  if (markdown) return [rows[0], rows[0].map(() => '---'), ...rows.slice(1)].map(row => `| ${row.join(' | ')} |`).join('\n')
  const widths = rows[0].map((_, column) => Math.max(...rows.map(row => row[column].length)))
  return rows.map(row => row.map((cell, column) => cell.padEnd(widths[column])).join('  ').trimEnd()).join('\n')
}

async function main () {
  if (args.help) return console.log(HELP)
  const cases = loadCases().filter(testCase => !args.case || args.case.includes(testCase.id))
  const names = args.library ?? Object.keys(libraries)
  for (const name of names) if (!libraries[name]) throw new Error(`unknown extractor: ${name}. Known: ${Object.keys(libraries).join(', ')}`)
  const missing = names.filter(name => name !== 'safe-extract-zip' && !fs.existsSync(path.join(__dirname, 'node_modules', name)))
  if (missing.length > 0) throw new Error(`not installed: ${missing.join(', ')}. Run: npm ci --prefix corpus --ignore-scripts`)
  if (cases.length === 0) throw new Error('no such case. Case ids are the file names in corpus/cases')

  const jobs = cases.flatMap(testCase => names.map(library => ({ testCase, library })))
  const results = new Array(jobs.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.max(2, Math.floor(os.availableParallelism() / 2)) }, async () => {
    while (next < jobs.length) {
      const index = next++
      const { testCase, library } = jobs[index]
      results[index] = { case: testCase.id, group: testCase.group, library, ...await judge(testCase, library) }
    }
  }))

  const version = name => name === 'safe-extract-zip' ? require('../package.json').version : require('./package.json').dependencies[name]
  const pick = (library, filter) => results.filter(result => result.library === library && filter(result))
  if (args.json) console.log(JSON.stringify(results, null, 2))
  else {
    const groups = [...new Set(cases.map(testCase => testCase.group))]
    const heading = markdown => name => markdown ? `${name} ${version(name)}` : `${name}@${version(name)}`
    if (args.markdown) {
      console.log(`# Results\n\nWritten by \`node corpus/run.js --markdown\` on ${process.platform} (${process.arch}) with Node ${process.version}. Do not edit by hand.\n`)
      console.log(table([['Extractor', ...groups], ...names.map(name => [heading(true)(name), ...groups.map(group => summary(pick(name, result => result.group === group)))])], true))
      console.log(`\n${Object.entries(LEGEND).map(([name, text]) => `- **${name}**: ${text}`).join('\n')}\n\nA number in front counts the cases in that group. The rest of the group is fine.\n\n## Notes\n`)
      for (const name of names) if (libraries[name].note) console.log(`- **${name}**: ${libraries[name].note}${libraries[name].known ? ` Already public: ${libraries[name].known.map(url => `[${url.split('/').slice(-1)[0]}](${url})`).join(', ')}.` : ''}`)
      for (const group of groups) {
        console.log(`\n## ${group}\n`)
        console.log(table([['Case', ...names], ...cases.filter(testCase => testCase.group === group).map(testCase => [`[${testCase.id}](../corpus/cases/${testCase.id}.json)`, ...names.map(name => pick(name, result => result.case === testCase.id)[0].outcome)])], true))
      }
    } else if (args.details) {
      console.log(table(results.map(result => [result.case, result.library, result.outcome, result.detail.replaceAll(/[^\x20-\x7e]/g, '?').slice(0, 100)])))
    } else {
      console.log(table([['', ...groups], ...names.map(name => [heading(false)(name), ...groups.map(group => summary(pick(name, result => result.group === group)))])]))
      console.log('\n' + Object.entries(LEGEND).map(([name, text]) => `${name}: ${text}`).join('\n'))
    }
  }
  if (results.some(result => result.library === 'safe-extract-zip' && result.outcome !== 'ok')) process.exitCode = 1
}

main().catch(err => { console.error(err.message); process.exitCode = 2 })

#!/usr/bin/env node
'use strict'
// Usage: node scripts/demo.js <archive.zip> > docs/demo.svg
//
// Runs the commands below for real, in a temporary directory, and draws what they printed.
// docs/demo.svg was made on Node 26.15.1 with the Chrome for Testing 159.0.8154.112 archive for macOS arm64.

const { spawnSync } = require('node:child_process')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

if (!process.argv[2]) {
  console.error('Usage: node scripts/demo.js <archive.zip> > docs/demo.svg')
  process.exit(2)
}

const root = path.join(__dirname, '..')
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-'))
fs.mkdirSync(path.join(dir, 'node_modules'))
fs.symlinkSync(root, path.join(dir, 'node_modules', 'safe-extract-zip'))
fs.symlinkSync(path.join(root, 'corpus/node_modules/extract-zip'), path.join(dir, 'node_modules', 'extract-zip'))
fs.symlinkSync(path.join(root, 'corpus'), path.join(dir, 'corpus'))
fs.symlinkSync(path.resolve(process.argv[2]), path.join(dir, 'chrome.zip'))
fs.writeFileSync(path.join(dir, 'old.js'), `const extract = require('extract-zip')
extract('chrome.zip', { dir: __filename + '.out' }).then(() => console.log('done'))
`)

const COMMANDS = [
  'node --version',
  'cat old.js',
  'node old.js; echo "exit code $?"',
  'sed s/extract-zip/safe-extract-zip/ old.js > new.js',
  'node new.js; echo "exit code $?"',
  'find old.js.out -type f | wc -l; find new.js.out -type f | wc -l',
  'node corpus/run.js --case link-relative | head -9'
]

const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
const lines = []
let time = 0
for (const command of COMMANDS) {
  const { stdout, stderr } = spawnSync('sh', ['-c', command], { cwd: dir, encoding: 'utf8', env: { ...process.env, PATH: `${path.dirname(process.execPath)}:${process.env.PATH}` } })
  time += 1.2
  lines.push({ text: `$ ${command}`, time, color: '#7ee787' })
  time += 0.6
  for (const text of (stdout + stderr).trimEnd().split('\n').filter(Boolean)) lines.push({ text, time, color: /NEVER|ESCAPES/.test(text) ? '#ff9b8e' : '#e6edf3' })
  lines.push({ text: '', time })
}
fs.rmSync(dir, { recursive: true, force: true })

const width = Math.ceil(Math.max(...lines.map(line => line.text.length)) * 8.1 + 32)
const height = lines.length * 18 + 20
console.log(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="extract-zip stops without a result on Node 26, safe-extract-zip finishes">
<style>text{font:13px ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;white-space:pre;animation:show .01s backwards}@keyframes show{from{opacity:.25}}@media(prefers-reduced-motion:reduce){text{animation:none}}</style>
<rect width="100%" height="100%" rx="8" fill="#0d1117"/>
${lines.map((line, index) => line.text && `<text x="16" y="${index * 18 + 26}" fill="${line.color}" style="animation-delay:${line.time.toFixed(1)}s" xml:space="preserve">${escape(line.text)}</text>`).filter(Boolean).join('\n')}
</svg>`)

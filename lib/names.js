'use strict'
// Which names and link targets are acceptable. Pure functions: `platform` is a parameter so that Windows rules can be tested anywhere.

const { zipError } = require('./reader.js')

/** @param {string} message */
const unsafe = message => zipError('ERR_ZIP_UNSAFE', message)

/** Names that Windows would quietly turn into something else. They are ordinary file names elsewhere (Linux ships an aux.c). @param {string} part */
function isWindowsTrap (part) {
  return /[<>:"|?*\x00-\x1f]|[. ]$/.test(part) || /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i.test(part)
}

/** Turns an entry name into path components below the destination, or throws. @param {string} fileName @param {string} [platform] */
function splitName (fileName, platform = process.platform) {
  const name = String(fileName).replaceAll('\\', '/')
  if (name.includes('\0')) throw unsafe(`null byte in name: ${name}`)
  if (/^([a-z]:|\/)/i.test(name)) throw unsafe(`absolute path: ${name}`)
  const parts = name.split('/').filter(part => part !== '' && part !== '.')
  if (parts.includes('..')) throw unsafe(`invalid relative path: ${name}`)
  if (platform === 'win32' && parts.some(isWindowsTrap)) throw unsafe(`name is not safe on Windows: ${name}`)
  return parts
}

/** Checks that a link stays inside: relative, `..` only at the start, never above the destination. Returns the directory it starts from and the names it follows there. @param {string} target @param {string[]} parts where the link goes @param {string} [platform] */
function splitTarget (target, parts, platform = process.platform) {
  const segments = target.split('/').filter(part => part !== '' && part !== '.')
  const ups = segments.findIndex(part => part !== '..')
  const names = ups < 0 ? [] : segments.slice(ups)
  const climbs = segments.length - names.length
  if (target === '' || /^\/|[\\\0]/.test(target) || /^[a-z]:/i.test(target) || names.includes('..') || climbs > parts.length - 1 ||
    (platform === 'win32' && names.some(isWindowsTrap))) {
    throw unsafe(`Out of bound symlink target "${target}" found while processing file ${parts.join('/')}`)
  }
  return { base: parts.slice(0, parts.length - 1 - climbs), names }
}

module.exports = { splitName, splitTarget, unsafe }

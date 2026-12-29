'use strict'
// Reads a ZIP archive. Everything here is bounds-checked parsing: this file never touches the destination.

const fs = require('node:fs/promises')
const { pipeline } = require('node:stream/promises')
const { setImmediate } = require('node:timers/promises')
const { promisify } = require('node:util')
const zlib = require('node:zlib')

/** @type {(data: Buffer, options: zlib.ZlibOptions) => Promise<{ buffer: Buffer, engine: zlib.InflateRaw }>} */
const inflateRaw = /** @type {any} */ (promisify(zlib.inflateRaw)) // with `info: true` it also returns the engine

const WINDOW = 16 * 1024
const CHUNK = 256 * 1024
const SMALL = 1024 * 1024
const MAX_NAME = 4096
const MAX_DIRECTORY = 64 * 1024 * 1024
const RATIO_FLOOR = 256 * 1024 * 1024
// General purpose flags. The first is any of the three that belong to encryption.
const ENCRYPTED = 0x1 | 0x40 | 0x2000
const DESCRIPTOR = 0x8
const UTF8 = 0x800

/**
 * @typedef {'ERR_ZIP_INVALID' | 'ERR_ZIP_UNSAFE' | 'ERR_ZIP_LIMIT' | 'ERR_ZIP_UNSUPPORTED'} Code
 * @typedef {import('../index.js').Entry} Entry
 * @typedef {{ size: number, read: (position: number, length: number) => Promise<Buffer>, close: () => Promise<void> }} Source
 * @typedef {{ maxEntries: number, maxSize: number, maxRatio: number }} Limits
 * @typedef {{ entry: Entry, position: number, size: number, compressedSize: number, crc: number, method: number, start: number, dataStart: number, end: number }} Item
 */

/** @param {Code} code @param {string} message */
function zipError (code, message) {
  // Entry names are attacker-controlled: keep control characters out of logs and terminals.
  const safe = message.replace(/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
  return Object.assign(new Error(safe), { code })
}

/** @param {string} message */
const invalid = message => zipError('ERR_ZIP_INVALID', message)

/** Lets the event loop run now and then in a long loop, or a timeout signal could not fire. @param {number} index @param {AbortSignal} [signal] */
async function breathe (index, signal) {
  if (index % 1000 !== 999) return
  await setImmediate()
  signal?.throwIfAborted()
}

/** @param {string | Uint8Array} file @returns {Promise<Source>} */
async function openSource (file) {
  if (file instanceof Uint8Array) {
    const buffer = Buffer.from(file.buffer, file.byteOffset, file.byteLength)
    return {
      size: buffer.length,
      async read (position, length) {
        if (position + length > buffer.length) throw invalid('unexpected end of file: the archive is truncated')
        return buffer.subarray(position, position + length)
      },
      async close () {}
    }
  }
  const handle = await fs.open(file, 'r')
  let window = Buffer.alloc(0)
  let windowStart = 0
  try {
    const { size } = await handle.stat()
    return {
      size,
      async read (position, length) {
        if (position + length > size) throw invalid('unexpected end of file: the archive is truncated')
        if (position < windowStart || position + length > windowStart + window.length) {
          // Headers are tiny and usually close together, so read a little ahead.
          const target = Buffer.allocUnsafe(Math.min(Math.max(length, WINDOW), size - position))
          let filled = 0
          while (filled < target.length) {
            const { bytesRead } = await handle.read(target, filled, target.length - filled, position + filled)
            if (bytesRead === 0) throw invalid('unexpected end of file: the archive is truncated')
            filled += bytesRead
          }
          if (length >= WINDOW) return target
          window = target
          windowStart = position
        }
        return window.subarray(position - windowStart, position - windowStart + length)
      },
      close: () => handle.close()
    }
  } catch (err) {
    await handle.close().catch(() => {})
    throw err
  }
}

/** @param {Buffer} buffer @param {number} offset */
function readUInt64 (buffer, offset) {
  const value = buffer.readBigUInt64LE(offset)
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw invalid('64-bit value is out of range')
  return Number(value)
}

/** Finds the central directory. @param {Source} source */
async function locateDirectory (source) {
  const tailLength = Math.min(source.size, 20 + 22 + 0xffff)
  const tailStart = source.size - tailLength
  const tail = await source.read(tailStart, tailLength)
  let at = tailLength - 22
  while (at >= 0 && tail.readUInt32LE(at) !== 0x06054b50) at--
  if (at < 0) throw invalid('end of central directory record signature not found')
  if (tail.readUInt16LE(at + 20) !== tailLength - at - 22) {
    throw invalid('invalid comment length: there is data after the end of the archive, or a second end record inside the comment')
  }
  const comment = decode(tail.subarray(at + 22), false)
  let disks = [tail.readUInt16LE(at + 4), tail.readUInt16LE(at + 6)]
  const short = { onDisk: tail.readUInt16LE(at + 8), count: tail.readUInt16LE(at + 10), size: tail.readUInt32LE(at + 12), offset: tail.readUInt32LE(at + 16) }
  let end = tailStart + at
  let found = short

  if (at >= 20 && tail.readUInt32LE(at - 20) === 0x07064b50) {
    // Go's archive/zip asks for the same two values.
    if (tail.readUInt32LE(at - 16) !== 0 || tail.readUInt32LE(at - 4) !== 1) throw zipError('ERR_ZIP_UNSUPPORTED', 'multi-disk zip files are not supported')
    const recordOffset = readUInt64(tail, at - 12)
    if (recordOffset + 56 > end - 20) throw invalid('invalid zip64 end of central directory locator')
    const record = await source.read(recordOffset, 56)
    if (record.readUInt32LE(0) !== 0x06064b50) throw invalid('invalid zip64 end of central directory record signature')
    disks = [...disks.map(disk => disk === 0xffff ? 0 : disk), record.readUInt32LE(16), record.readUInt32LE(20)]
    found = { onDisk: readUInt64(record, 24), count: readUInt64(record, 32), size: readUInt64(record, 40), offset: readUInt64(record, 48) }
    // A reader that ignores zip64 must not see a different directory than we do.
    for (const [key, unset] of /** @type {const} */ ([['onDisk', 0xffff], ['count', 0xffff], ['size', 0xffffffff], ['offset', 0xffffffff]])) {
      if (short[key] !== unset && short[key] !== found[key]) throw invalid(`the zip64 and classic end records disagree about the directory ${key}`)
    }
    end = recordOffset
  }
  if (disks.some(disk => disk !== 0) || found.onDisk !== found.count) {
    throw zipError('ERR_ZIP_UNSUPPORTED', 'multi-disk zip files are not supported')
  }
  return { ...found, end, comment }
}

/** The records one by one, because a single entry can have 16,383 of them. @param {Buffer} buffer */
function * extraRecords (buffer) {
  for (let at = 0; at + 4 <= buffer.length;) {
    const end = at + 4 + buffer.readUInt16LE(at + 2)
    if (end > buffer.length) throw invalid('extra field length exceeds extra field buffer size')
    yield { id: buffer.readUInt16LE(at), data: buffer.subarray(at + 4, end) }
    at = end
  }
}

/** The two extra fields that matter here. Up to 3 bytes at the end that are no field are ignored: zipalign leaves them in Android packages. @param {Buffer} buffer */
function readExtra (buffer) {
  /** @type {Buffer | undefined} */
  let zip64
  /** @type {Buffer | undefined} */
  let unicodeName
  for (const { id, data } of extraRecords(buffer)) {
    if (id !== 0x0001 && id !== 0x7075) continue
    if (id === 0x0001 ? zip64 : unicodeName) throw invalid('an extra field that must be unique occurs twice')
    if (id === 0x0001) zip64 = data
    else unicodeName = data
  }
  return { zip64, unicodeName }
}

/** Replaces 32-bit placeholders with the values in the zip64 extra field. @param {number[]} values @param {Buffer} [zip64] */
function widen (values, zip64) {
  if (!zip64) return values
  let at = 0
  return values.map(value => {
    if (value !== 0xffffffff) return value
    if (at + 8 > zip64.length) throw invalid('zip64 extended information extra field is too short')
    at += 8
    return readUInt64(zip64, at - 8)
  })
}

const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■\u00a0'
const strictUtf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** @param {Buffer} bytes @param {boolean} flagged */
function decode (bytes, flagged) {
  if (flagged) return bytes.toString('utf8')
  // Many tools, macOS among them, write UTF-8 without setting the flag. Node's own zlib.ZipFile guesses the same way.
  try { return strictUtf8.decode(bytes) } catch {}
  return Array.from(bytes, byte => byte < 0x80 ? String.fromCharCode(byte) : CP437[byte - 0x80]).join('')
}

/** @param {Buffer} raw @param {number} flags @param {Buffer} [unicodeName] */
function decodeName (raw, flags, unicodeName) {
  // Info-ZIP Unicode Path: only valid while its checksum still matches the plain name.
  const valid = unicodeName && unicodeName.length > 5 && unicodeName[0] === 1 && unicodeName.readUInt32LE(1) === zlib.crc32(raw)
  const name = (valid ? unicodeName.toString('utf8', 5) : decode(raw, (flags & UTF8) !== 0)).replaceAll('\\', '/')
  if (raw.length === 0 || Math.max(raw.length, Buffer.byteLength(name)) > MAX_NAME) throw invalid(`an entry has an empty name or one longer than ${MAX_NAME} bytes`)
  return name
}

/** @param {Entry} entry @param {string} [why] */
const about = (entry, why = '') => `${why}: ${entry.fileName}`

/** The entry object handed to `onEntry`. Field names follow yauzl, because extract-zip exposed yauzl's entries. @implements {Entry} */
class ZipEntry {
  #extra
  #comment

  /** @param {Buffer} header @param {Buffer} raw @param {Buffer} extra @param {Buffer} comment */
  constructor (header, raw, extra, comment) {
    const { zip64, unicodeName } = readExtra(extra)
    this.#extra = extra
    this.#comment = comment
    this.versionMadeBy = header.readUInt16LE(4)
    this.versionNeededToExtract = header.readUInt16LE(6)
    this.generalPurposeBitFlag = header.readUInt16LE(8)
    this.compressionMethod = header.readUInt16LE(10)
    this.lastModFileTime = header.readUInt16LE(12)
    this.lastModFileDate = header.readUInt16LE(14)
    this.crc32 = header.readUInt32LE(16)
    this.fileNameLength = raw.length
    this.extraFieldLength = extra.length
    this.fileCommentLength = comment.length
    this.internalFileAttributes = header.readUInt16LE(36)
    this.externalFileAttributes = header.readUInt32LE(38)
    this.fileName = decodeName(raw, this.generalPurposeBitFlag, unicodeName)
    const [size, compressedSize, offset] = widen([header.readUInt32LE(24), header.readUInt32LE(20), header.readUInt32LE(42)], zip64)
    this.uncompressedSize = size
    this.compressedSize = compressedSize
    this.relativeOffsetOfLocalHeader = offset
  }

  // Made when somebody asks: they can take many times the memory of their bytes in the file.
  get extraFields () { return [...extraRecords(this.#extra)] }
  get fileComment () { return decode(this.#comment, (this.generalPurposeBitFlag & UTF8) !== 0) }
  get comment () { return this.fileComment }

  getLastModDate () {
    const { lastModFileDate: date, lastModFileTime: time } = this
    return new Date((date >> 9) + 1980, (date >> 5 & 15) - 1, date & 31, time >> 11, time >> 5 & 63, (time & 31) * 2)
  }

  isEncrypted () { return (this.generalPurposeBitFlag & ENCRYPTED) !== 0 }
  isCompressed () { return this.compressionMethod === 8 }
}

/** Checks one local header against its central directory record, and finds the data. @param {Source} source @param {Item} item @param {Buffer} raw the name as stored in the central directory @param {number} directoryStart */
async function readLocalHeader (source, item, raw, directoryStart) {
  const { entry, start } = item
  if (start + 30 > directoryStart) throw invalid(about(entry, 'local header is outside the archive'))
  const header = await source.read(start, 30)
  if (header.readUInt32LE(0) !== 0x04034b50) throw invalid(about(entry, `invalid local file header signature 0x${header.readUInt32LE(0).toString(16)}`))
  const nameLength = header.readUInt16LE(26)
  item.dataStart = start + 30 + nameLength + header.readUInt16LE(28)
  item.end = item.dataStart + entry.compressedSize
  if (item.end > directoryStart) throw invalid(about(entry, 'file data overflows file bounds'))
  const rest = await source.read(start + 30, item.dataStart - start - 30)
  const name = rest.subarray(0, nameLength)
  const flags = header.readUInt16LE(6)
  const { zip64, unicodeName } = readExtra(rest.subarray(nameLength))
  if (!name.equals(raw) || decodeName(name, flags, unicodeName) !== entry.fileName) throw invalid(about(entry, 'local and central headers disagree about the name'))

  const [size, compressedSize] = widen([header.readUInt32LE(22), header.readUInt32LE(18)], zip64)
  /** @type {[string, number, number][]} */
  const pairs = [
    ['flags', flags & (ENCRYPTED | DESCRIPTOR | UTF8), entry.generalPurposeBitFlag & (ENCRYPTED | DESCRIPTOR | UTF8)],
    ['compression method', header.readUInt16LE(8), entry.compressionMethod],
    // Zero means "not known yet". Google's apksigner.jar has such zeros even without announcing a data descriptor.
    ['checksum', header.readUInt32LE(14) || entry.crc32, entry.crc32],
    ['compressed size', compressedSize || entry.compressedSize, entry.compressedSize],
    ['uncompressed size', size || entry.uncompressedSize, entry.uncompressedSize]
  ]
  for (const [what, local, central] of pairs) if (local !== central) throw invalid(about(entry, `local and central headers disagree about the ${what}`))
}

/** Reads and cross-checks every header. Nothing is extracted. @param {Source} source @param {Limits} limits @param {AbortSignal} [signal] */
async function readArchive (source, limits, signal) {
  const directory = await locateDirectory(source)
  if (directory.count > limits.maxEntries) throw zipError('ERR_ZIP_LIMIT', `the archive has ${directory.count} entries, more than maxEntries (${limits.maxEntries})`)
  if (directory.size > MAX_DIRECTORY) throw zipError('ERR_ZIP_LIMIT', `the central directory is larger than ${MAX_DIRECTORY / 1024 / 1024} MiB`)
  if (directory.offset + directory.size > directory.end) throw invalid('the central directory does not fit in the file')
  const records = await source.read(directory.offset, directory.size)

  /** @type {Item[]} */
  const items = []
  /** @type {[Item, Buffer][]} */
  const named = []
  let at = 0
  let total = 0
  for (let index = 0; index < directory.count; index++) {
    await breathe(index, signal)
    if (at + 46 > records.length) throw invalid('the central directory ends before its last entry')
    const signature = records.readUInt32LE(at)
    if (signature !== 0x02014b50) throw invalid(`invalid central directory file header signature: 0x${signature.toString(16)}`)
    const nameEnd = at + 46 + records.readUInt16LE(at + 28)
    const extraEnd = nameEnd + records.readUInt16LE(at + 30)
    const next = extraEnd + records.readUInt16LE(at + 32)
    if (next > records.length) throw invalid('the central directory ends before its last entry')
    const name = records.subarray(at + 46, nameEnd)
    const disk = records.readUInt16LE(at + 34)
    if (disk !== 0 && disk !== 0xffff) throw zipError('ERR_ZIP_UNSUPPORTED', 'multi-disk zip files are not supported') // 0xffff: see zip64
    const entry = new ZipEntry(records.subarray(at, at + 46), name, records.subarray(nameEnd, extraEnd), records.subarray(extraEnd, next))
    at = next

    if (entry.generalPurposeBitFlag & ENCRYPTED) throw zipError('ERR_ZIP_UNSUPPORTED', about(entry, 'entry is encrypted'))
    if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) throw zipError('ERR_ZIP_UNSUPPORTED', about(entry, `unsupported compression method ${entry.compressionMethod}`))
    if (entry.compressionMethod === 0 && entry.compressedSize !== entry.uncompressedSize) {
      throw invalid(about(entry, `compressed/uncompressed size mismatch for stored file (${entry.compressedSize} != ${entry.uncompressedSize})`))
    }
    total += entry.uncompressedSize
    if (total > limits.maxSize) throw zipError('ERR_ZIP_LIMIT', `the archive expands to more than maxSize (${limits.maxSize} bytes)`)
    /** @type {Item} */
    const item = { entry, position: index + 1, size: entry.uncompressedSize, compressedSize: entry.compressedSize, crc: entry.crc32, method: entry.compressionMethod, start: entry.relativeOffsetOfLocalHeader, dataStart: 0, end: 0 }
    items.push(item)
    named.push([item, name])
  }
  if (at !== records.length || directory.offset + directory.size !== directory.end) throw invalid('the central directory does not end where the archive says it does')
  if (total > RATIO_FLOOR && total > source.size * limits.maxRatio) {
    throw zipError('ERR_ZIP_LIMIT', `the archive expands to ${total} bytes, more than maxRatio (${limits.maxRatio}) times its own size`)
  }

  // In the order of the file, so that no byte is read for two entries, however many records point at it.
  named.sort(([a], [b]) => a.start - b.start)
  let previousEnd = 0
  for (const [index, [item, name]] of named.entries()) {
    await breathe(index, signal)
    if (item.start < previousEnd) throw invalid(about(item.entry, 'entry overlaps another entry'))
    await readLocalHeader(source, item, name, directory.offset)
    previousEnd = item.end
  }
  return { items, zipfile: { entryCount: directory.count, entriesRead: 0, fileSize: source.size, comment: directory.comment } }
}

/**
 * Streams one entry to `write` and checks it against the size and CRC-32 that were announced.
 * Uses the numbers read during planning, so nothing a callback does to `entry` can loosen the checks.
 * @param {Source} source @param {Item} item @param {(chunk: Buffer) => Promise<unknown>} write @param {AbortSignal} [signal]
 */
async function readContent (source, item, write, signal) {
  let size = 0
  let crc = 0
  let used = item.compressedSize
  /** @param {Buffer} chunk */
  const accept = async chunk => {
    size += chunk.length
    if (size > item.size) throw invalid(about(item.entry, `more data than the announced ${item.size} bytes`))
    crc = zlib.crc32(chunk, crc)
    if (chunk.length > 0) await write(chunk)
  }
  try {
    if (item.compressedSize <= SMALL && item.size <= SMALL) {
      const data = await source.read(item.dataStart, item.compressedSize)
      if (item.method === 8 && data.length > 0) {
        const { buffer, engine } = await inflateRaw(data, { maxOutputLength: item.size + 1, info: true })
        await accept(buffer)
        used = engine.bytesWritten
      } else await accept(data)
    } else {
      const chunks = async function * () {
        for (let at = item.dataStart; at < item.end; at += CHUNK) yield source.read(at, Math.min(CHUNK, item.end - at))
      }
      /** @param {AsyncIterable<Buffer>} chunks */
      const drain = async chunks => { for await (const chunk of chunks) await accept(chunk) }
      if (item.method === 8) {
        const engine = zlib.createInflateRaw({ chunkSize: CHUNK })
        await pipeline(chunks, engine, drain, { signal })
        used = engine.bytesWritten
      } else await pipeline(chunks, drain, { signal })
    }
  } catch (err) {
    const { code } = /** @type {NodeJS.ErrnoException} */ (err)
    if (code === 'ERR_BUFFER_TOO_LARGE') throw invalid(about(item.entry, `more data than the announced ${item.size} bytes`))
    if (code?.startsWith('Z_')) throw invalid(about(item.entry, `corrupt compressed data (${/** @type {Error} */ (err).message})`))
    throw err
  }
  if (size !== item.size) throw invalid(about(item.entry, `less data than the announced ${item.size} bytes`))
  if (used !== item.compressedSize) throw invalid(about(item.entry, 'data after the end of the compressed stream'))
  if (crc !== item.crc) throw invalid(about(item.entry, 'checksum mismatch'))
}

module.exports = { breathe, openSource, readArchive, readContent, zipError }

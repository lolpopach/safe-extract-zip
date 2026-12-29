'use strict'
// Builds a zip, valid or broken, from the "archive" part of a case file. The fields are documented in corpus/README.md.

const zlib = require('node:zlib')

const TYPES = { file: 0o100000, dir: 0o040000, link: 0o120000, device: 0o020000, block: 0o060000, fifo: 0o010000, socket: 0o140000 }

const u16 = value => { const b = Buffer.alloc(2); b.writeUInt16LE(value & 0xffff); return b }
const u32 = value => { const b = Buffer.alloc(4); b.writeUInt32LE(value >>> 0); return b }
const u64 = value => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(value)); return b }

function bytes (value = '') {
  if (typeof value === 'string') return Buffer.from(value)
  if (value.hex !== undefined) return Buffer.from(value.hex, 'hex')
  return Buffer.from(value.repeat.repeat(value.count))
}

function extraField ({ id, unicodeName, ...value }, name) {
  const data = unicodeName === undefined ? bytes(value.data) : Buffer.concat([Buffer.from([1]), u32(zlib.crc32(name)), bytes(unicodeName)])
  return Buffer.concat([u16(unicodeName === undefined ? id : 0x7075), u16(value.length ?? data.length), data])
}

function prepare (entry) {
  const type = entry.type ?? 'file'
  const data = bytes(type === 'link' ? entry.target : entry.data)
  const deflated = entry.method === 'deflate'
  const body = Buffer.concat([deflated ? zlib.deflateRawSync(data, { level: 9 }) : data, bytes(entry.tail)])
  const name = bytes(entry.name)
  const mode = TYPES[type] | parseInt(entry.mode ?? (type === 'dir' ? '755' : '644'), 8)
  const truth = {
    name,
    flags: (/[^\x00-\x7f]/.test(name.toString('latin1')) ? 0x800 : 0) | (entry.descriptor ? 8 : 0),
    method: typeof entry.method === 'number' ? entry.method : deflated ? 8 : 0,
    crc: zlib.crc32(data),
    compressedSize: body.length,
    size: data.length,
    host: entry.host ?? 3,
    attributes: entry.attributes ?? ((mode << 16) | (type === 'dir' ? 16 : 0)) >>> 0
  }
  const known = entry.descriptor ? { ...truth, crc: 0, compressedSize: 0, size: 0 } : truth
  const adjust = (base, changes = {}) => ({ ...base, ...changes, name: changes.name === undefined ? base.name : bytes(changes.name) })
  const extra = Buffer.concat((entry.extra ?? []).map(field => extraField(field, name)))
  const localExtra = entry.localExtra ? Buffer.concat(entry.localExtra.map(field => extraField(field, name))) : extra
  return { entry, body, extra, localExtra, truth, local: adjust(known, entry.local), central: adjust(truth, entry.central) }
}

function build (archive) {
  const parts = [bytes(archive.prepend)]
  let offset = parts[0].length
  const push = (...buffers) => { for (const b of buffers) { parts.push(b); offset += b.length } }

  const entries = []
  for (const entry of archive.entries ?? []) {
    for (let n = 0; n < (entry.repeat ?? 1); n++) entries.push(prepare({ ...entry, name: typeof entry.name === 'string' ? entry.name.replaceAll('{{n}}', String(n)) : entry.name }))
  }
  for (const item of entries) {
    const { local, entry } = item
    if (entry.sharesDataOf !== undefined) { item.start = entries[entry.sharesDataOf].start; continue }
    item.start = offset
    const wide = entry.zip64 ? Buffer.concat([u16(1), u16(16), u64(local.size), u64(local.compressedSize)]) : Buffer.alloc(0)
    const extra = Buffer.concat([wide, item.localExtra])
    push(u32(0x04034b50), u16(20), u16(local.flags), u16(local.method), u16(0), u16(0x5b21), u32(local.crc),
      u32(entry.zip64 ? 0xffffffff : local.compressedSize), u32(entry.zip64 ? 0xffffffff : local.size),
      u16(local.name.length), u16(extra.length), local.name, extra, item.body)
    if (entry.descriptor) push(u32(0x08074b50), u32(item.truth.crc), u32(item.truth.compressedSize), u32(item.truth.size))
  }

  const directoryStart = offset
  for (const { central, entry, extra: plain, start } of entries) {
    const at = central.offset ?? start
    const wide = entry.zip64 ? Buffer.concat([u16(1), u16(24), u64(central.size), u64(central.compressedSize), u64(at)]) : Buffer.alloc(0)
    const extra = Buffer.concat([wide, plain])
    push(u32(0x02014b50), u16(central.host << 8 | 20), u16(20), u16(central.flags), u16(central.method), u16(0), u16(0x5b21), u32(central.crc),
      u32(entry.zip64 ? 0xffffffff : central.compressedSize), u32(entry.zip64 ? 0xffffffff : central.size),
      u16(central.name.length), u16(extra.length), u16(0), u16(central.disk ?? 0), u16(0), u32(central.attributes), u32(entry.zip64 ? 0xffffffff : at), central.name, extra)
  }

  const truth = { count: entries.length, onDisk: undefined, size: offset - directoryStart, offset: directoryStart, disk: 0, locatorDisk: 0, disks: 1 }
  const end = { ...truth, ...archive.end }
  if (archive.zip64) {
    const record = offset
    const wide = { ...truth, ...archive.zip64 }
    push(u32(0x06064b50), u64(44), u16(45), u16(45), u32(0), u32(0), u64(wide.onDisk ?? wide.count), u64(wide.count), u64(wide.size), u64(wide.offset))
    push(u32(0x07064b50), u32(wide.locatorDisk), u64(record), u32(wide.disks))
  }
  const comment = bytes(archive.comment)
  push(u32(0x06054b50), u16(end.disk), u16(end.disk), u16(end.onDisk ?? end.count), u16(end.count), u32(end.size), u32(end.offset), u16(archive.commentLength ?? comment.length), comment, bytes(archive.append))

  const zip = Buffer.concat(parts)
  if (archive.corrupt) zip[entries[archive.corrupt.entry].start + 30 + entries[archive.corrupt.entry].local.name.length + archive.corrupt.byte] ^= 0xff
  return zip.subarray(0, zip.length - (archive.truncate ?? 0))
}

module.exports = { build }

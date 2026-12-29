'use strict'
// The extractors that run.js compares, each called the way its own README shows for extracting a whole archive.
// `notCompared` lists groups where a package makes no claim we could hold it to.
// To add one: pin its exact version in package.json and add an entry here. Run it privately first (see README.md).

module.exports = {
  'safe-extract-zip': {
    extract: (zip, dir, options) => require('..')(zip, { dir, ...options })
  },
  'extract-zip': {
    notCompared: ['format'],
    note: 'Unmaintained since 2020.',
    known: ['https://github.com/advisories/GHSA-7pqw-9j4j-h8q3', 'https://github.com/advisories/GHSA-jmr9-qjv8-65gv', 'https://github.com/max-mapper/extract-zip/issues/139', 'https://github.com/thejoshwolfe/yauzl/pull/141'],
    extract: (zip, dir) => require('extract-zip')(zip, { dir })
  },
  '@electron-internal/extract-zip': {
    notCompared: ['integrity', 'format'],
    note: 'Its SECURITY.md covers verified Electron archives only and puts untrusted ones out of scope.',
    extract: async (zip, dir) => (await import('@electron-internal/extract-zip')).default(zip, { dir })
  },
  'adm-zip': {
    notCompared: ['integrity', 'format'],
    note: 'Writes symlink entries as small text files, which is safe but breaks macOS apps.',
    known: ['https://github.com/cthackers/adm-zip/issues/401'],
    extract: (zip, dir) => new (require('adm-zip'))(zip).extractAllTo(dir, true, true)
  },
  unzipper: {
    notCompared: ['integrity', 'format'],
    note: 'Writes symlink entries as small text files, which is safe but breaks macOS apps.',
    known: ['https://github.com/ZJONSSON/node-unzipper/issues/364', 'https://github.com/ZJONSSON/node-unzipper/issues/115'],
    extract: async (zip, dir) => (await require('unzipper').Open.file(zip)).extract({ path: dir })
  },
  decompress: {
    notCompared: ['format'],
    note: 'Unmaintained since 2020. It has a maintained fork, @xhmikosr/decompress, which is not in this table. It writes entries at the same time, so link-after-file and link-chain-inside can end differently from run to run.',
    known: ['https://github.com/advisories/GHSA-m5fg-qjq5-56fv', 'https://github.com/advisories/GHSA-hrh2-vp3x-79xf', 'https://github.com/thejoshwolfe/yauzl/pull/141'],
    extract: (zip, dir) => require('decompress')(zip, dir)
  },
  yauzl: {
    note: 'A reader: it never writes files. It promises to reject names that leave the directory and data of the wrong length, and says in its README that it does not check CRC-32 and ignores local headers. extract-zip and decompress use it.',
    known: ['https://github.com/thejoshwolfe/yauzl#no-crc-32-checking', 'https://github.com/thejoshwolfe/yauzl#local-file-headers-are-ignored'],
    notCompared: ['format'],
    readerFor: ['paths', 'integrity', 'valid'],
    async extract (zip) {
      const zipfile = await require('yauzl').openPromise(zip)
      for await (const entry of zipfile.eachEntry()) {
        if (entry.fileName.endsWith('/')) continue
        for await (const chunk of await zipfile.openReadStreamPromise(entry)) void chunk
      }
    }
  }
}

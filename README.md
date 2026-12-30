# safe-extract-zip

Extracts zip files in Node.js, including files you do not trust, with the same call as `extract-zip`.

`extract-zip` had its last release in June 2020. It has two open advisories
([GHSA-7pqw-9j4j-h8q3](https://github.com/advisories/GHSA-7pqw-9j4j-h8q3), [GHSA-jmr9-qjv8-65gv](https://github.com/advisories/GHSA-jmr9-qjv8-65gv)):
an archive can write files outside the target directory. On Node 26 it can also stop half way without an error
([why](docs/node-26-stall.md)). This package fixes both and has no dependencies.

Do you need it?

- **Current versions of @puppeteer/browsers, Cypress, Electron and @electron/packager no longer use extract-zip.** If it comes from one of those, update that package instead.
- **Only the hang on Node 26 bothers you?** Overriding one dependency of extract-zip [is enough](docs/node-26-stall.md#ways-out).
- **You call extract-zip yourself, are tied to an older version, or use one of the packages that still depend on it?** Then this is for you.

![On Node 26.15.1 extract-zip exits with code 0 after 37 of 343 files, safe-extract-zip extracts all of them](docs/demo.svg)

## Install

> **Not on npm yet.** Until version 1.0.0 is released here, do not install a package with this name: it would not be this one.

```sh
npm install safe-extract-zip
```

Node 20.15 or later (not 21, and 22 from 22.2). If one of your dependencies uses `extract-zip`, add this to your `package.json` instead:

```json
"overrides": { "extract-zip": "npm:safe-extract-zip@^1.0.0" }
```

[docs/migrating.md](docs/migrating.md) has the pnpm version and every difference in behaviour.

## Use

```js
const extract = require('safe-extract-zip') // or: import extract from 'safe-extract-zip'

await extract('/tmp/upload.zip', { dir: '/tmp/upload' }) // dir must be absolute
```

Tighter limits and a timeout for uploads, and telling a bad archive from a full disk:

```js
try {
  await extract(file, { dir, maxEntries: 1000, maxSize: 100e6, signal: AbortSignal.timeout(30_000) })
} catch (err) {
  if (!String(err.code).startsWith('ERR_ZIP_')) throw err // ENOSPC, EACCES, a timeout, ...
  console.error('Not a usable archive:', err.message)
}
```

Look at each entry before it is written. Throw to stop:

```js
await extract(file, {
  dir,
  onEntry (entry, zipfile) {
    console.log(`${zipfile.entriesRead}/${zipfile.entryCount} ${entry.fileName}`)
  }
})
```

| Option | Default | |
| --- | --- | --- |
| `dir` | required | Absolute path. Created if missing. |
| `onEntry(entry, zipfile)` | | Called before each entry is written. May be async. |
| `defaultDirMode`, `defaultFileMode` | `0o755`, `0o644` | For archives that store no modes. |
| `signal` | | An `AbortSignal`. |
| `maxEntries` | 200,000 | Files, links and directories. |
| `maxSize` | 16 GiB | Total size after extraction. |
| `maxRatio` | 200 | Size after extraction divided by archive size. Applied above 256 MiB. |

`ERR_ZIP_UNSAFE` means a name, link or file type that is not allowed, `ERR_ZIP_INVALID` a damaged or contradictory archive, `ERR_ZIP_LIMIT` one over a limit,
and `ERR_ZIP_UNSUPPORTED` encryption, a split archive or a compression method other than deflate.

## How it works

It reads and checks every header, plans the whole tree, and only then writes. An archive with a bad name, link, duplicate or size leaves
nothing on disk. Directories are made one level at a time and never through a link, files are always created new, and symlinks come last and are
then followed to their end. Every file is checked against its CRC-32. [docs/design.md](docs/design.md) has the threat model, the argument that nothing gets out, and
why it has its own reader.

## Compared with other packages

[corpus/](corpus/README.md) holds 98 small archives, described in JSON: attacks, broken files, and valid ones that must keep working. A runner tries each
against these packages, each called the way its README shows.

| | Cases that write or link outside | Cases that never settle | Symlinks inside the archive | 202 MB archive on Node 26.15.1 |
| --- | --- | --- | --- | --- |
| safe-extract-zip 1.0.0 | 0 | 0 | kept | finishes |
| extract-zip 2.0.1 | 11 | 3 | kept | never settles |
| @electron-internal/extract-zip 1.0.11 | 0 | 0 | kept | finishes |
| adm-zip 0.7.2 | 0 | 0 | become text files | finishes |
| unzipper 0.12.5 | 5 | 0 | become text files | finishes |
| decompress 4.2.1 | 8 or 9 | 3 | kept | finishes |

The numbers cover the cases each package was compared on, and a 0 is not a guarantee. Problems shown here were public before this table was made.
[docs/results.md](docs/results.md) has every case, the links, and what was not compared.

When something else fits better:

- **@electron-internal/extract-zip** is Electron's own replacement. It is native code and ESM only, and its documentation supports only Electron's archives.
- **adm-zip** also creates and edits archives.
- **yauzl**, **fflate** and Node's experimental `zlib.ZipFile` read archives without writing files. Use one if you want the contents in memory, and
  keep in mind that safe paths are then up to you.

Time to extract, median of 5 runs, Apple M4, Node 24.24.0:

| Archive | extract-zip 2.0.1 | safe-extract-zip |
| --- | --- | --- |
| Chrome for Testing 159, macOS arm64, 202 MB | 2.09 s | 1.46 s |
| Electron 45.8.2, macOS arm64, 121 MB | 1.32 s | 0.98 s |

Reproduce with `node scripts/bench.js <archive.zip>`.

## Limits

- Another process that changes `dir` during the extraction can defeat the checks. Extract into a directory only you can write to, and
  not twice into the same one at the same time.
- Some errors only show while writing: damaged data, a full disk, an abort, or an entry that meets a link, a directory or a name that counts as the same
  on that disk (`a` and `A`). The files written before that stay. Extract into a new directory and rename it if you need all or nothing.
- An upload can ask for many tiny directories. Lower `maxEntries` and pass a `signal`, as above.
- The tests run on Linux, macOS and Windows, on Node 20, 22, 24 and 26. On Windows 9 of the 148 are skipped, among them those for chains of symlinks and for permissions. Use beyond the tests was on macOS only. On Windows, creating symlinks needs Developer Mode or a privilege.
- It is new. yauzl has ten years of use behind it, this reader has none.
- No encryption, no other compression methods, no creating archives, no command line program.

## Check it yourself

```sh
git clone https://github.com/lolpopach/safe-extract-zip && cd safe-extract-zip
npm ci && npm test                        # types, corpus, and the expectations of extract-zip's own tests
npm ci --prefix corpus --ignore-scripts   # the other packages, at pinned versions
node corpus/run.js                        # the comparison, about 20 seconds
node scripts/fuzz.js 30                   # 30 seconds of damaged archives
```

Found an archive that behaves badly? [Adding it is one JSON file.](corpus/README.md)

This package was written with the help of an AI model (Claude). The tests, corpus and commands above are there so that you do not have to take its word.

MIT. Parts follow extract-zip (BSD-2-Clause), see [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

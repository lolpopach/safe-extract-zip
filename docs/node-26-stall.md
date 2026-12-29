# Why extract-zip never finishes on Node 26

On some Node versions `await extract(...)` from extract-zip 2.0.1 neither resolves nor rejects. The process has
nothing left to wait for and ends with exit code 0, in the middle of the archive. It was reported as
[extract-zip #154](https://github.com/max-mapper/extract-zip/issues/154).

## Which versions

Measured on macOS (arm64) with the official builds from nodejs.org, extracting a 202 MB Chrome for Testing archive:

| Node | extract-zip 2.0.1 |
| --- | --- |
| 20.20.2, 22.24.0, 24.15.0, 24.18.0, 24.24.0, 26.0.0 | finishes, 675 paths |
| 24.16.0, 24.17.0, 26.1.0, 26.8.0, 26.15.1 | never settles, 80 paths written |

The official macOS build of 26.8.0 calls itself `v26.8.0-alpha.0.0.0`.

Whether a given archive triggers it depends on sizes and timing. Small archives often work.

A damaged archive does the same on every Node version: if an entry holds more or less data than announced, extract-zip never settles. That has another cause, described in
[extract-zip #139](https://github.com/max-mapper/extract-zip/issues/139) and [yauzl #141](https://github.com/thejoshwolfe/yauzl/pull/141), and yauzl 3 fixed it too.

## Cause

1. extract-zip 2.0.1 uses yauzl 2.10, which reads the file through fd-slicer 1.1.0.
2. When fd-slicer reaches the end of an entry it sets `this.destroyed = true` and then calls `this.push(null)`.
   When that code was written, `destroyed` was an ordinary property. Today it is part of Node's stream state, so the stream now
   counts as destroyed while it still holds data that nobody has read.
3. [nodejs/node#62557](https://github.com/nodejs/node/pull/62557), released in 24.16.0 and 26.1.0, made `pause()` and
   `resume()` do nothing on a destroyed stream. If the reader was paused because the disk was slower than the
   source, nothing can wake it again. The rest of the data and the `end` event never arrive.

The change was undone on the 24 line in 24.18.0. It is still there in 26.15.1.

This program shows it without any zip code:

```js
const { Readable, Writable } = require('node:stream')

class Source extends Readable {
  constructor () { super({ highWaterMark: 64 }); this.left = 8 }
  _read () {
    if (this.left-- > 0) return void setImmediate(() => this.push('xxxx'))
    this.destroyed = true // what fd-slicer 1.1.0 does
    this.push(null)
  }
}

let ended = false
let bytes = 0
const slow = new Writable({
  highWaterMark: 4,
  write (chunk, _, done) { bytes += chunk.length; setTimeout(done, 50) }
})
new Source().on('end', () => { ended = true }).pipe(slow)
process.on('exit', () => console.log(process.version, { ended, bytes }))
```

It prints `{ ended: false, bytes: 4 }` on the affected versions and `{ ended: true, bytes: 32 }` on the others. Without the
line that sets `destroyed` it prints `{ ended: true, bytes: 32 }` everywhere.

## Ways out

- **Keep extract-zip, replace only yauzl**: `"overrides": { "extract-zip": { "yauzl": "3.4.0" } }`. yauzl fixed this in 3.3.1.
  With 3.4.0 the same archive finished on 24.16.0 and 26.15.1. The two symlink advisories against extract-zip remain.
- **Replace extract-zip**: see [migrating.md](migrating.md).

safe-extract-zip has no stream classes of its own. It reads with `FileHandle.read` and passes the data through Node's own
`zlib.createInflateRaw` with `stream/promises` `pipeline`. Its tests and the same 202 MB archive pass on 24.16.0, 26.1.0 and 26.15.1.

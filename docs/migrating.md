# Moving from extract-zip

> **Not on npm yet.** Until version 1.0.0 is released, do not install a package with this name: it would not be this one.

## Your own code

```sh
npm uninstall extract-zip && npm install safe-extract-zip
```

Change the name in `require('extract-zip')` or `import extract from 'extract-zip'`. The call, the options and their
defaults are the same, and so are the TypeScript import styles. Node 20.15, 22.2 or later is needed.

Coming from extract-zip 1.x: it took a callback, `extract(file, { dir }, callback)`. Since 2.0 the call returns a promise.

## A dependency of yours uses it

Add this to the `package.json` of your application and run `npm install`:

```json
"overrides": { "extract-zip": "npm:safe-extract-zip@^1.0.0" }
```

`npm ls extract-zip` shows whether it worked. If extract-zip is also one of your direct dependencies, change that line
to the same `npm:` value, because npm refuses an override that contradicts a direct dependency.

With pnpm, the same goes into `pnpm-workspace.yaml`:

```yaml
overrides:
  extract-zip: "npm:safe-extract-zip@^1.0.0"
```

Tested with `@puppeteer/browsers` 2.10.5, which depends on extract-zip 2, on Node 26.15.1 (macOS), with npm and with pnpm 10.15.
Installing Chrome Headless Shell 159.0.8154.112 ended half way with exit code 0 without the override. With it, the browser was
installed and started. Before the first release this ran against a local registry that served the packed files. Yarn calls the
field `resolutions`; that was not tested.

## Every deliberate difference

### Archives that are refused now

The error has a `code`: `ERR_ZIP_UNSAFE`, `ERR_ZIP_INVALID`, `ERR_ZIP_LIMIT` or `ERR_ZIP_UNSUPPORTED`.

- A symlink whose target is absolute, leads outside `dir`, is empty, has `..` after a name (`a/../b`), contains `\`, or starts with a drive letter (`C:x`).
  extract-zip creates it.
- A link that leads through a symlink which the archive did not bring, and links that go round in circles or through more than 40 others.
- Two entries with the same name, or names the file system treats as the same (`readme` and `README` on most Macs and on Windows).
  extract-zip keeps the last one.
- Devices, pipes and sockets. extract-zip writes them as ordinary files.
- Data that does not match its CRC-32, or its announced size. extract-zip does not check the first, and never settles on the second.
- Local and central headers that disagree about name, method, size, checksum or flags, and a zip64 or Unicode name field that occurs twice. A zero checksum or size in the local header is accepted.
- Entries whose data overlap, data after the end of the compressed stream, more central directory entries than announced, end records that contradict each other or
  mention a second disk, or a second end record in the comment.
- More than 200,000 files and directories, more than 16 GiB of content, or more than 200 times the size of the archive (once
  it is above 256 MiB). Change these with `maxEntries`, `maxSize` and `maxRatio`; `Infinity` turns one off.
- Names or link targets longer than 4,096 bytes, link targets that together are longer than the archive (and than 16 KiB), and a central directory over 64 MiB.
  These are fixed.
- On Windows only: names Windows would change or treat as something else (`NUL`, `file.txt:stream`, a trailing dot or space).

### Same archive, different behaviour

- **All headers are checked before anything is written.** A bad header in the last entry leaves nothing behind, and `dir` is
  not created. extract-zip writes the entries before it.
- **An existing file is removed and created again**, so the new file always has the archive's mode. An existing symlink is replaced
  too. extract-zip writes through it, or fails with `EEXIST` if the entry is itself a link.
- **A file that fails half way is removed.** extract-zip leaves it.
- Symlinks are created after all files. If the system does not allow creating them, nothing is written; extract-zip stops at the first one.
- Directories always keep read, write and search permission for their owner.
- Names in UTF-8 without the UTF-8 flag, which macOS writes, are read as UTF-8. extract-zip reads them as CP437, so `é` came out as `├⌐`.
- `opts` is not modified. extract-zip replaced `opts.dir` with its real path.

### API

- `file` can also be a `Uint8Array` or `Buffer` with the bytes of the archive.
- New options: `signal`, `maxEntries`, `maxSize`, `maxRatio`.
- If `onEntry` returns a promise, the extraction waits for it, and stops if it rejects. extract-zip does not wait, and a rejection there is an unhandled one, which ends the process. `signal` cannot interrupt your function.
- `onEntry(entry, zipfile)`: `entry` has the fields of a yauzl 2 entry. Changing `fileName` or `externalFileAttributes` works, and the
  new values pass the same checks. A new name must be free: renaming `a` to `b` is refused while the archive has another `b`, even one that is
  about to be renamed too. Changing any other field has no effect. `zipfile` is a plain object with `entryCount`, `entriesRead`,
  `fileSize` and `comment`. It has no `close()`; throw from `onEntry` or use `signal` to stop. In TypeScript, a callback whose second parameter has
  yauzl's `ZipFile` type no longer compiles. Remove that type, or use `extract.ZipFile`. yauzl's `Entry` type still works.
- Messages for parsing errors differ in places. Use `code`.
- No `extract-zip` command line program, and no output for `DEBUG=extract-zip`.

### Left out on purpose

Creating archives, listing without extracting, encryption, compression methods other than stored and deflate, multi-part archives, restoring
modification times, parallel writes, an option to skip or allow unsafe entries, and relative `dir`.

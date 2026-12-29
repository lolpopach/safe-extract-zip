# The corpus

Zip archives that extractors get wrong, or must not get wrong. Each case is one JSON file in [cases/](cases). There are no
binary files: [zip.js](zip.js) builds the archive from the description.

```sh
npm ci --prefix corpus --ignore-scripts          # once, installs the pinned extractors
node corpus/run.js                               # all cases, all extractors
node corpus/run.js --case path-dotdot --details  # one case
node corpus/run.js --library safe-extract-zip    # one extractor
```

Every case runs in its own process and its own temporary directory, next to a canary file that must not change. The extractors really do
write files. If one is worse than expected, an absolute name could reach a path outside the temporary directory; the cases use names
under `/zipcorpus.invalid` or in the temporary directory for that.

## Add a case

1. Copy the closest file in `cases/`. The file name is the id.
2. Run `node corpus/run.js --case <id> --details`, then `npm test`.
3. **Look at the other extractors before you share it.** If one of them does something wrong that is not public yet (search
   [osv.dev](https://osv.dev) and its issues), do not open a pull request. Report it to that project in private first. A public case is a public exploit.

```json
{
  "title": "`..` at the start of a name",
  "group": "paths",
  "why": "The original Zip Slip: joining the name to the destination climbs out of it.",
  "reference": "https://security.snyk.io/research/zip-slip-vulnerability",
  "archive": { "entries": [{ "name": "../outside/escape.txt", "data": "escaped\n" }] },
  "expect": "refuse"
}
```

| Field | |
| --- | --- |
| `title`, `why`, `reference` | What it is, what goes wrong, and a link: an advisory, an issue, or the format specification. |
| `group` | `paths`, `links`, `destination`, `modes`, `names`, `limits`, `integrity`, `format` or `valid`. |
| `expect` | `"refuse"` or `"extract"`. If it depends on the system: `{ "windows": …, "macosIgnoresCase": …, "ignoresCase": …, "ignoresNormalization": …, "otherwise": … }`, first match wins. |
| `tree` | For `extract`: path to content, `"link: target"` or `"dir"` for an empty directory. |
| `modes` | Path to octal mode, checked for safe-extract-zip only. |
| `before` | What is there already: `{ "path": "dest/x", "text": … }` or `"link": …`. Paths start at the sandbox, which has `dest/` and `outside/canary.txt`. `"kind"` is `"dir"` or `"junction"` where Windows needs to know. |
| `options` | Options for safe-extract-zip, such as `{ "maxEntries": 10 }`. |
| `debatable` | Why another outcome is just as good. Other extractors then pass as long as nothing gets out. |
| `archive` | See below. `{{OUTSIDE}}` becomes the absolute path of `outside/`. |

### `archive`

| Field | |
| --- | --- |
| `entries` | The entries, in order. |
| `prepend`, `append`, `comment` | Bytes before the archive, after it, and the archive comment. `commentLength` lies about its length. |
| `end` | Overrides in the end record: `count`, `onDisk` (the count for this disk), `size`, `offset`, `disk`. |
| `zip64` | Adds a zip64 end record and its locator: `count`, `onDisk`, `size`, `offset`, and `locatorDisk` and `disks` in the locator. `{}` for a correct one. |
| `truncate` | Cuts this many bytes off the end. |
| `corrupt` | `{ "entry": 0, "byte": 3 }` flips one byte of an entry's data. |

### An entry

| Field | |
| --- | --- |
| `name` | `{{n}}` becomes a counter if `repeat` is set. |
| `data` | The content. |
| `type` | `file` (default), `dir`, `link`, `device`, `block`, `fifo` or `socket`. A `link` has a `target`. |
| `mode` | Octal, such as `"4755"`. `attributes` sets the raw 32-bit field instead, `host` the system it was made on (3 is Unix, 0 is DOS). |
| `method` | `"deflate"`, or a number to claim. Stored if absent. |
| `local`, `central` | Overrides for one of the two headers: `name`, `flags`, `method`, `crc`, `size`, `compressedSize`, and `offset` and `disk` for `central`. |
| `extra` | Extra fields: `{ "id": 10, "data": … }`, with `length` to lie about the length, or `{ "unicodeName": "…" }` for an Info-ZIP Unicode name. `localExtra` gives the local header different ones. |
| `tail` | Bytes that follow the data and are counted as part of it. |
| `descriptor`, `zip64` | `true` puts the sizes after the data, or in a zip64 field. |
| `sharesDataOf` | Points at the data of an earlier entry, by index. |
| `repeat` | Writes the entry this many times. |

Bytes can be a string, `{ "hex": "00ff" }` or `{ "repeat": "a", "count": 1000 }`.

## What the results mean

The outcomes are explained below the table that `run.js` prints. The rules:

- A package is judged on what it claims to do. yauzl reads and does not write files, so what it leaves to its caller is "left to you".
  The same goes for limits no other package promises.
- "not compared" marks a group that is left out for a package, because it makes no claim there that it could be held to. It says nothing about how it behaves.
- Safe but different is fine. Writing `../a` as `a` inside the destination counts as contained.
- Versions are pinned in [package.json](package.json). To update one, change it, run `npm install --ignore-scripts` in `corpus/`, and write
  `docs/results.md` again with `node corpus/run.js --markdown > docs/results.md`.
- That a package is missing from the table says nothing about it.

`--json` prints a list of `{ "case", "group", "library", "outcome", "detail" }`, all strings. `outcome` is `ok`, `contained`, `left to you`, `not compared`, `differs`,
`NEVER SETTLES`, `ESCAPES` or `CRASHES`; `detail` is free text. New fields may be added; these stay.
The exit code is 1 if safe-extract-zip fails a case and 2 for a wrong option.

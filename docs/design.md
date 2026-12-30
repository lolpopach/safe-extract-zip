# Design

## What it promises

You call `extract(file, { dir })` with an archive written by an attacker. The attacker does not control your process, your options or
anything else that is running. Then:

1. Nothing is created, changed or deleted outside the real path of `dir`.
2. No symlink made from the archive leads outside `dir`, not even through other links, now or after more files of the same archive are written.
3. No file gets setuid, setgid or sticky bits, and no device, pipe or socket is created.
4. No more than `maxSize` bytes and `maxEntries` files and directories are written. Memory and processor time grow in step with the archive and with
   what it creates, not faster. That is measured, not proven: see [Work and memory](#work-and-memory).
5. Every file that is written has the length and CRC-32 the archive announced.
6. The promise settles.

This also holds when `dir` already contains files and links from an earlier archive.

## What it does not promise

- **Another process that changes `dir` at the same time.** Node has no `openat`, so a check and the write after it use a path twice.
  Someone who can swap a directory for a link in between can redirect a write. Extract into a directory only you can write to.
- **Two extractions into the same directory at once.** They count as that other process and replace each other's files. When one cleans up after an error it
  leaves what is visibly not its own, but there is a moment between looking and deleting.
- **What your own code does meanwhile.** `onEntry` is trusted: if it swaps a directory that was already created for a symlink, later files go through it. If the archive is
  a buffer, do not change it before the promise settles. Checks that already passed are not repeated.
- **What the files contain.** A program inside the archive is still that program. An archive can also replace files
  that are already in `dir`, so do not extract over a directory you run code from.
- **Links that were in `dir` before.** They are never followed for writing, and new links through them are refused, but they are
  not removed if the archive does not name them.
- **A crash.** If the process is killed, the file it was writing stays, incomplete. Data is not flushed with `fsync`.
- **Hidden data.** Bytes between entries are ignored, and so are the contents of data descriptors.
- **Windows and Linux in practice.** The tests run there in CI. Everything else (large archives, the comparison of speed, case-insensitive and FAT volumes) was tried on macOS only.

## When something is refused

| Problem | What is on disk afterwards |
| --- | --- |
| Anything visible in the headers or in link targets: names, duplicates, limits, sizes, overlaps | Nothing. `dir` is not even created. |
| Symlinks cannot be created there (no permission on Windows, or the file system has none) | An empty `dir`. This is tried before the first file, if the archive has links. |
| Corrupt data, a full disk, an error from `onEntry`, `signal` | The entries before it, complete and checked. The file in progress is removed, and so is an older file it was to replace. Symlinks are missing, because they are made last. |
| Something that only shows on disk: names only the file system considers equal (`a` and `A`), or an entry that meets a directory or link already in `dir` | Same as above. No symlink of this archive stays. |

Extract into a new temporary directory and rename it when the promise resolves if you need all or nothing.

## How it stays inside

It plans everything first and then writes.

**Names.** `\` counts as `/`. A name with a null byte, a leading `/`, a drive letter or a `..` component is refused; empty and `.`
components are dropped. What is left is a list of plain names below `dir`.

**Directories** are created one level at a time. If one exists, `lstat` must say it is a real directory. So no write
passes through a link, whether the archive or somebody earlier made it.

**Files** are always new. `lstat` says what is there. A directory is refused, anything else is unlinked and never opened, and then the file is created with
`O_CREAT | O_EXCL | O_NOFOLLOW`. Unlinking a symlink or a file with several names does not touch what else leads to it.

**Links** are created last. By then every directory that holds one has been created or found to be a real directory, and nothing that happens from there on removes a directory.
So creating a link never passes through another one, in whatever order they come. Two rules together keep the links themselves inside:

1. *The text.* A target must be relative and may have `..` only at the start, not more of them than the link has parent directories. The link's
   parent is a real directory at a known depth, so the `..` steps end at a real directory at or below `dir`.
2. *The disk.* When all links exist, each one is followed from there, one name at a time. A real directory is one step down, so still inside. One of our own links has
   passed rule 1 as well, and is followed in the same way; its end is inside for the same reason. A file, or nothing, is where the way stops: a name in
   a real directory inside `dir`. A symlink that this run did not make, or a 41st link in a row, is refused.

If one link is refused, all links of this run are removed; the error is about the refused link even if one of them cannot be deleted. The disk is asked, not the archive, because only the file system knows whether `Loop` and `loop` are the same.
Where a link ends does not depend on what leads to it, and nothing is written after the last link. So its end is remembered and used again, and no link is followed twice.

**Callbacks.** If `onEntry` changes a name or mode, the entry is planned again and must pass the same checks. From then on only the checked copy is used, so changing the entry
object later has no effect.

**The same name.** Which names are equal depends on the file system (case, Unicode normalisation, `ß`). It is not guessed.
The library remembers the inode of every file and link it created. If a later entry finds one of those in its place, the two names are the same
and the archive is refused.

**One reading of the archive.** Attacks often rely on two programs seeing different archives in the same bytes. So these must agree, or the archive is refused:

- the local and the central header of an entry: name (also the Info-ZIP Unicode name), method, checksum, sizes, and the flags for encryption, UTF-8 and a data descriptor. The zip64 field
  and the Unicode name may occur once in each;
- the zip64 and the classic end record, and the number of disks everywhere, also for each entry: one;
- the end of the directory and the place where the archive says it ends;
- the end of the compressed stream and the end of the entry's data. Entries must not overlap.

A zero checksum or size in a local header, also in its zip64 field, means "not known yet" and is accepted, even without the flag that announces a data descriptor. Google's `apksigner.jar` has
one of those. Up to 3 bytes at the end of the extra fields that form no field are ignored, because Android's `zipalign` leaves them. The central values are always checked against the data. In 251 archives from package caches (jar, apk, whl and zip, 142,729 entries) none of these rules
refused one, and the entries were the same as yauzl's.

## Work and memory

An archive can be built to make a reader work hard. What the work grows with:

- **Headers.** Local headers are read in the order of the file, and an entry that overlaps the one before is refused first. So no byte is a header twice, however many
  records point at it. The central directory is held in memory and may be 64 MiB. Extra fields and comments are only taken apart when `onEntry` asks for them.
- **Links.** Each is followed once, with one `lstat` for each name in its target. All targets together may not be longer than the archive (or 16 KiB, if that
  is more), however well they compress. A name and its slash are two characters, so that is at most one `lstat` for every two bytes of the archive, or 8,192 if
  it is smaller than 16 KiB. Besides that there are up to three for each entry and directory. Examples: 8,445 in 0.2 s for an archive of 7,771 bytes, 41,302 in 0.9 s for 114,281 bytes.
- **Files and directories.** One or a few system calls each, and `maxEntries` counts directories that are only implied by a name. Four bytes can ask for one: an archive of
  675 kB with 160,800 nested directories took about 31 s. Lower `maxEntries` for uploads, and use `signal`.
- **Data.** It is streamed. Deflate can expand about 1,030 times, and `maxRatio` only looks at more than 256 MiB, so a small archive can cost the time and space of that much data.

`test/cost.test.js` counts or measures these for the archives that are worst by this reasoning. The fuzzer builds random ones and fails if one takes more than
500 ms plus 30 ms for each kB (five times that in CI), or more than 16 MB plus 10 times its size. It runs with `maxEntries: 5000`: the archive of nested directories above would
exceed that, because each call takes longer the deeper the path is. That cost ends where the system's longest path does.

## Why it has its own reader

The alternative was yauzl 3.4.0, which is good, maintained and has ten years in the field. This reader has none. So it was tried: the same `index.js` on top of yauzl.
`npm test` passed with it. Measured on an Apple M4 with Node 24.24.0:

| | Own reader | With yauzl |
| --- | --- | --- |
| Lines of this package when it was tried | 693 | 581 |
| Lines of dependencies | 0 | 1,384 |
| Reading the headers of 200,000 entries | 0.8 s | 10.5 s |
| Memory kept for them | 178 MB | 502 MB |
| Extracting 5,872 small files | 1 | 1.5 to 1.7 times as long |

yauzl leaves to its caller, and says so, the CRC-32 and the comparison of local and central headers. It also does not check for overlaps, for data after the compressed stream, or
where the directory ends. So the end records had to be parsed here anyway, a second time, and all checks stayed. yauzl replaced 112 lines that take fields apart. That is
too little for a dependency and the extra time.

What speaks against it: nobody but its author has used this reader. It is therefore compared with yauzl. The fuzzer checks that both see the same entries in every
archive that is accepted, and the 251 archives above were listed identically.

There are 719 lines to read, comments included (`wc -l index.js lib/*.js`). extract-zip 2.0.1 installs about 2,800 lines of JavaScript in 12 packages, not counting their tests.

## Windows, FAT and exFAT

The rules come from the documentation and the source code of Node and libuv. The tests run on Windows in CI, except 9 that need chains of symlinks or Unix permissions. What the points
below say about junctions and mounted volumes was not tried.

- **Looking first.** Windows has no `O_NOFOLLOW`, and creating a file "only if it is new" follows a symlink whose target is missing
  ([golang/go#73702](https://github.com/golang/go/issues/73702) is the same problem in Go). That is why `lstat` comes before every create, on all systems.
- **Junctions** are directory links that anybody may create. `lstat` reports them as symlinks, so they are treated as such. A volume mounted in a folder counts as a directory, as on other systems.
- **Creating symlinks** needs a privilege or Developer Mode. One is tried before the first file is written.
- **File links and directory links** are different things on Windows. Node picks the kind from what the target is at that moment. A link to a directory by way of a link that comes
  later in the archive gets the wrong kind and does not open. extract-zip has the same limit.
- **Inodes.** Where a file system reports none, two equal names are not noticed and the later file replaces the earlier one, as in extract-zip. A link that leads through
  another link is refused there. FAT32 and exFAT were tried on macOS: an inode is only final once the file has data, so it is read after writing.

## Limits

| Option | Default | Why |
| --- | --- | --- |
| `maxEntries` | 200,000 | Three times the Node.js source archive (57,295). Reading that many headers took 0.8 to 0.9 s and 415 MB at most, with the event loop blocked for 11 ms at most on an idle machine. |
| `maxSize` | 16 GiB | Larger than SDKs and browsers, smaller than most disks. Lower it if your disk is smaller. |
| `maxRatio` | 200 | Only above 256 MiB of content. Deflate can reach about 1,030. |

The announced sizes are checked against the limits first, and the data against the announced sizes while it is written. Measured on
an Apple M4 with Node 24.24.0.

Fixed: 4,096 bytes for a name or a link target, 64 MiB for the central directory, 40 links in a row, and link targets that together are longer than the archive.

## Fuzzing

```sh
node scripts/fuzz.js [seconds] [seed]
```

It changes valid and hostile archives at random (bytes, header fields, order, length), builds random trees of files and links for a directory
that already holds symlinks leading out, and builds archives that are expensive for their size. It extracts them into a sandbox with a canary file and
checks that nothing left the sandbox, that every error has a code, that the promise settled, that time and memory stayed in proportion, and that yauzl reads
the same entries. The same seed gives the same archives.

Last recorded run before 1.0.0: seeds 404, 501 and 502, 50 seconds each, 9,465 archives, no problem found. 542 of them were accepted, and those were also
compared with yauzl. The others were refused. The most expensive ones took 55% of the time and 8% of the memory they were allowed.

Reviews before the release found links that could end outside by way of a symlink from before, work that grew much faster than the archive, and
header fields that were not compared. The fuzzer was extended after each so that it finds the old version's mistake, and there is a test or a case for every one.

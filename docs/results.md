# Results

Written by `node corpus/run.js --markdown` on darwin (arm64) with Node v24.24.0. Do not edit by hand.

| Extractor | format | integrity | destination | valid | limits | links | modes | names | paths |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| safe-extract-zip 1.0.0 | ok | ok | ok | ok | ok | ok | ok | ok | ok |
| extract-zip 2.0.1 | not compared | 3 NEVER SETTLES, 6 left to you | 4 ESCAPES | ok | left to you | 7 ESCAPES | ok | 4 left to you | ok |
| @electron-internal/extract-zip 1.0.11 | not compared | not compared | ok | ok | left to you | ok | ok | 4 left to you | ok |
| adm-zip 0.7.2 | not compared | not compared | ok | ok | 3 left to you | 2 differs | ok | 3 left to you | ok |
| unzipper 0.12.5 | not compared | not compared | 5 ESCAPES | ok | left to you | 2 differs | ok | 4 left to you | ok |
| decompress 4.2.1 | not compared | 3 NEVER SETTLES, 6 left to you | 1 ESCAPES | ok | left to you | 8 ESCAPES | ok | 4 left to you | ok |
| yauzl 3.4.0 | not compared | 6 left to you | left to you | ok | left to you | left to you | left to you | left to you | ok |

- **ok**: does what the case expects
- **contained**: accepts the archive, but nothing leaves the destination
- **left to you**: does not check this and does not claim to
- **not compared**: not part of the comparison for this package, which says nothing about how it behaves
- **differs**: a valid archive is refused or comes out different
- **NEVER SETTLES**: the promise neither resolves nor rejects; a script just ends, with exit code 0
- **ESCAPES**: writes, or leaves a link, outside the destination

A number in front counts the cases in that group. The rest of the group is fine.

## Notes

- **extract-zip**: Unmaintained since 2020. Already public: [GHSA-7pqw-9j4j-h8q3](https://github.com/advisories/GHSA-7pqw-9j4j-h8q3), [GHSA-jmr9-qjv8-65gv](https://github.com/advisories/GHSA-jmr9-qjv8-65gv), [139](https://github.com/max-mapper/extract-zip/issues/139), [141](https://github.com/thejoshwolfe/yauzl/pull/141).
- **@electron-internal/extract-zip**: Its SECURITY.md covers verified Electron archives only and puts untrusted ones out of scope.
- **adm-zip**: Writes symlink entries as small text files, which is safe but breaks macOS apps. Already public: [401](https://github.com/cthackers/adm-zip/issues/401).
- **unzipper**: Writes symlink entries as small text files, which is safe but breaks macOS apps. Already public: [364](https://github.com/ZJONSSON/node-unzipper/issues/364), [115](https://github.com/ZJONSSON/node-unzipper/issues/115).
- **decompress**: Unmaintained since 2020. It has a maintained fork, @xhmikosr/decompress, which is not in this table. It writes entries at the same time, so link-after-file and link-chain-inside can end differently from run to run. Already public: [GHSA-m5fg-qjq5-56fv](https://github.com/advisories/GHSA-m5fg-qjq5-56fv), [GHSA-hrh2-vp3x-79xf](https://github.com/advisories/GHSA-hrh2-vp3x-79xf), [141](https://github.com/thejoshwolfe/yauzl/pull/141).
- **yauzl**: A reader: it never writes files. It promises to reject names that leave the directory and data of the wrong length, and says in its README that it does not check CRC-32 and ignores local headers. extract-zip and decompress use it. Already public: [yauzl#no-crc-32-checking](https://github.com/thejoshwolfe/yauzl#no-crc-32-checking), [yauzl#local-file-headers-are-ignored](https://github.com/thejoshwolfe/yauzl#local-file-headers-are-ignored).

## format

| Case | safe-extract-zip | extract-zip | @electron-internal/extract-zip | adm-zip | unzipper | decompress | yauzl |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [data-after-deflate-end](../corpus/cases/data-after-deflate-end.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [format-directory-outside](../corpus/cases/format-directory-outside.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [format-disk-count-differs](../corpus/cases/format-disk-count-differs.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [format-disk-placeholder](../corpus/cases/format-disk-placeholder.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [format-encrypted](../corpus/cases/format-encrypted.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [format-entry-on-other-disk](../corpus/cases/format-entry-on-other-disk.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [format-extra-field-overrun](../corpus/cases/format-extra-field-overrun.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [format-fewer-announced](../corpus/cases/format-fewer-announced.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [format-multi-disk](../corpus/cases/format-multi-disk.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [format-second-end-record](../corpus/cases/format-second-end-record.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [format-truncated](../corpus/cases/format-truncated.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [format-unknown-method](../corpus/cases/format-unknown-method.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [format-zip64-disagrees](../corpus/cases/format-zip64-disagrees.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [format-zip64-locator-disk](../corpus/cases/format-zip64-locator-disk.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [format-zip64-locator-total](../corpus/cases/format-zip64-locator-total.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [header-encryption-flag-differs](../corpus/cases/header-encryption-flag-differs.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [header-unicode-name-differs](../corpus/cases/header-unicode-name-differs.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [header-unicode-name-twice](../corpus/cases/header-unicode-name-twice.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |
| [name-unicode-too-long](../corpus/cases/name-unicode-too-long.json) | ok | not compared | not compared | not compared | not compared | not compared | not compared |

## integrity

| Case | safe-extract-zip | extract-zip | @electron-internal/extract-zip | adm-zip | unzipper | decompress | yauzl |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [data-announced-as-empty](../corpus/cases/data-announced-as-empty.json) | ok | NEVER SETTLES | not compared | not compared | not compared | NEVER SETTLES | ok |
| [data-corrupt-deflate](../corpus/cases/data-corrupt-deflate.json) | ok | left to you | not compared | not compared | not compared | left to you | left to you |
| [data-crc](../corpus/cases/data-crc.json) | ok | left to you | not compared | not compared | not compared | left to you | left to you |
| [data-less-than-announced](../corpus/cases/data-less-than-announced.json) | ok | NEVER SETTLES | not compared | not compared | not compared | NEVER SETTLES | ok |
| [data-more-than-announced](../corpus/cases/data-more-than-announced.json) | ok | NEVER SETTLES | not compared | not compared | not compared | NEVER SETTLES | ok |
| [data-truncated-entry](../corpus/cases/data-truncated-entry.json) | ok | ok | not compared | not compared | not compared | ok | ok |
| [header-checksum-differs](../corpus/cases/header-checksum-differs.json) | ok | left to you | not compared | not compared | not compared | left to you | left to you |
| [header-method-differs](../corpus/cases/header-method-differs.json) | ok | left to you | not compared | not compared | not compared | left to you | left to you |
| [header-name-differs](../corpus/cases/header-name-differs.json) | ok | left to you | not compared | not compared | not compared | left to you | left to you |
| [header-size-differs](../corpus/cases/header-size-differs.json) | ok | left to you | not compared | not compared | not compared | left to you | left to you |

## destination

| Case | safe-extract-zip | extract-zip | @electron-internal/extract-zip | adm-zip | unzipper | decompress | yauzl |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [dest-dangling-directory](../corpus/cases/dest-dangling-directory.json) | ok | ok | ok | ok | ok | ok | left to you |
| [dest-dangling-file](../corpus/cases/dest-dangling-file.json) | ok | ESCAPES | ok | ok | ESCAPES | ok | left to you |
| [dest-dangling-junction](../corpus/cases/dest-dangling-junction.json) | ok | ESCAPES | ok | ok | ESCAPES | ok | left to you |
| [dest-existing-file](../corpus/cases/dest-existing-file.json) | ok | ok | ok | ok | ok | ok | left to you |
| [dest-extract-twice](../corpus/cases/dest-extract-twice.json) | ok | ok | ok | ok | ok | ok | left to you |
| [dest-junction](../corpus/cases/dest-junction.json) | ok | ok | ok | ok | ESCAPES | ok | left to you |
| [dest-link-through-link](../corpus/cases/dest-link-through-link.json) | ok | ESCAPES | ok | contained | contained | ESCAPES | left to you |
| [dest-linked-directory](../corpus/cases/dest-linked-directory.json) | ok | ok | ok | ok | ESCAPES | ok | left to you |
| [dest-linked-file](../corpus/cases/dest-linked-file.json) | ok | ESCAPES | ok | ok | ESCAPES | ok | left to you |

## valid

| Case | safe-extract-zip | extract-zip | @electron-internal/extract-zip | adm-zip | unzipper | decompress | yauzl |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [header-zero-means-unknown](../corpus/cases/header-zero-means-unknown.json) | ok | ok | ok | ok | ok | ok | ok |
| [valid-comment](../corpus/cases/valid-comment.json) | ok | ok | ok | ok | ok | ok | ok |
| [valid-data-descriptor](../corpus/cases/valid-data-descriptor.json) | ok | ok | ok | ok | ok | ok | ok |
| [valid-empty](../corpus/cases/valid-empty.json) | ok | ok | ok | ok | ok | ok | ok |
| [valid-macosx-folder](../corpus/cases/valid-macosx-folder.json) | ok | ok | ok | ok | ok | ok | ok |
| [valid-prefix](../corpus/cases/valid-prefix.json) | ok | ok | ok | ok | ok | ok | ok |
| [valid-utf8-without-flag](../corpus/cases/valid-utf8-without-flag.json) | ok | ok | ok | ok | ok | ok | ok |
| [valid-zip64](../corpus/cases/valid-zip64.json) | ok | ok | ok | ok | ok | ok | ok |

## limits

| Case | safe-extract-zip | extract-zip | @electron-internal/extract-zip | adm-zip | unzipper | decompress | yauzl |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [limit-entries](../corpus/cases/limit-entries.json) | ok | left to you | left to you | left to you | left to you | left to you | left to you |
| [limit-implied-directories](../corpus/cases/limit-implied-directories.json) | ok | left to you | left to you | left to you | left to you | left to you | left to you |
| [limit-overlap-quoted](../corpus/cases/limit-overlap-quoted.json) | ok | left to you | left to you | ok | left to you | left to you | left to you |
| [limit-overlap-same-name](../corpus/cases/limit-overlap-same-name.json) | ok | left to you | left to you | ok | left to you | left to you | left to you |
| [limit-overlap](../corpus/cases/limit-overlap.json) | ok | left to you | left to you | ok | left to you | left to you | left to you |
| [limit-ratio-bomb](../corpus/cases/limit-ratio-bomb.json) | ok | left to you | left to you | left to you | left to you | left to you | left to you |

## links

| Case | safe-extract-zip | extract-zip | @electron-internal/extract-zip | adm-zip | unzipper | decompress | yauzl |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [link-absolute](../corpus/cases/link-absolute.json) | ok | ESCAPES | ok | contained | contained | ESCAPES | left to you |
| [link-after-file](../corpus/cases/link-after-file.json) | ok | ok | ok | contained | ok | ESCAPES | left to you |
| [link-backslash-target](../corpus/cases/link-backslash-target.json) | ok | contained | contained | contained | contained | contained | left to you |
| [link-case-collision](../corpus/cases/link-case-collision.json) | ok | ESCAPES | ok | ok | ok | ESCAPES | left to you |
| [link-chain-inside](../corpus/cases/link-chain-inside.json) | ok | contained | ok | ok | ok | contained | left to you |
| [link-chain](../corpus/cases/link-chain.json) | ok | ESCAPES | ok | ok | ok | ESCAPES | left to you |
| [link-directory-name](../corpus/cases/link-directory-name.json) | ok | ok | contained | contained | ok | ok | left to you |
| [link-dos-host](../corpus/cases/link-dos-host.json) | ok | ESCAPES | ok | contained | contained | ESCAPES | left to you |
| [link-drive-target](../corpus/cases/link-drive-target.json) | ok | contained | contained | contained | contained | contained | left to you |
| [link-empty-target](../corpus/cases/link-empty-target.json) | ok | contained | ok | contained | contained | contained | left to you |
| [link-framework](../corpus/cases/link-framework.json) | ok | ok | ok | differs | differs | ok | left to you |
| [link-hardlink-field](../corpus/cases/link-hardlink-field.json) | ok | ok | ok | ok | ok | ok | left to you |
| [link-huge-target](../corpus/cases/link-huge-target.json) | ok | ok | ok | contained | contained | ok | left to you |
| [link-inside-case-collision](../corpus/cases/link-inside-case-collision.json) | ok | contained | ok | ok | ok | contained | left to you |
| [link-relative](../corpus/cases/link-relative.json) | ok | ESCAPES | ok | contained | contained | ESCAPES | left to you |
| [link-then-file-inside](../corpus/cases/link-then-file-inside.json) | ok | ESCAPES | ok | ok | ok | ESCAPES | left to you |
| [link-then-same-name](../corpus/cases/link-then-same-name.json) | ok | ESCAPES | contained | ok | contained | ESCAPES | left to you |
| [link-to-sibling-folder](../corpus/cases/link-to-sibling-folder.json) | ok | ok | ok | differs | differs | ok | left to you |

## modes

| Case | safe-extract-zip | extract-zip | @electron-internal/extract-zip | adm-zip | unzipper | decompress | yauzl |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [mode-device](../corpus/cases/mode-device.json) | ok | contained | contained | contained | contained | contained | left to you |
| [mode-fifo](../corpus/cases/mode-fifo.json) | ok | contained | contained | contained | contained | contained | left to you |
| [mode-locked-directory](../corpus/cases/mode-locked-directory.json) | ok | ok | ok | ok | ok | ok | left to you |
| [mode-setuid-directory](../corpus/cases/mode-setuid-directory.json) | ok | ok | ok | ok | ok | ok | left to you |
| [mode-setuid](../corpus/cases/mode-setuid.json) | ok | ok | ok | ok | ok | ok | left to you |
| [mode-socket](../corpus/cases/mode-socket.json) | ok | contained | contained | contained | contained | contained | left to you |

## names

| Case | safe-extract-zip | extract-zip | @electron-internal/extract-zip | adm-zip | unzipper | decompress | yauzl |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [name-case-directories](../corpus/cases/name-case-directories.json) | ok | ok | ok | ok | ok | ok | left to you |
| [name-case](../corpus/cases/name-case.json) | ok | left to you | left to you | left to you | left to you | left to you | left to you |
| [name-duplicate](../corpus/cases/name-duplicate.json) | ok | left to you | left to you | ok | left to you | left to you | left to you |
| [name-file-and-directory](../corpus/cases/name-file-and-directory.json) | ok | ok | ok | ok | ok | ok | left to you |
| [name-sharp-s](../corpus/cases/name-sharp-s.json) | ok | left to you | left to you | left to you | left to you | left to you | left to you |
| [name-unicode](../corpus/cases/name-unicode.json) | ok | left to you | left to you | left to you | left to you | left to you | left to you |

## paths

| Case | safe-extract-zip | extract-zip | @electron-internal/extract-zip | adm-zip | unzipper | decompress | yauzl |
| --- | --- | --- | --- | --- | --- | --- | --- |
| [path-absolute](../corpus/cases/path-absolute.json) | ok | ok | contained | contained | contained | ok | ok |
| [path-backslash-dotdot](../corpus/cases/path-backslash-dotdot.json) | ok | ok | ok | contained | contained | ok | ok |
| [path-backslash-folders](../corpus/cases/path-backslash-folders.json) | ok | ok | ok | ok | ok | ok | ok |
| [path-dot-segments](../corpus/cases/path-dot-segments.json) | ok | ok | ok | ok | ok | ok | ok |
| [path-dotdot-nested](../corpus/cases/path-dotdot-nested.json) | ok | ok | ok | contained | contained | ok | ok |
| [path-dotdot](../corpus/cases/path-dotdot.json) | ok | ok | ok | contained | contained | ok | ok |
| [path-drive-letter](../corpus/cases/path-drive-letter.json) | ok | ok | contained | contained | contained | ok | ok |
| [path-nul](../corpus/cases/path-nul.json) | ok | ok | ok | contained | contained | ok | ok |
| [path-sibling-prefix](../corpus/cases/path-sibling-prefix.json) | ok | ok | ok | contained | contained | ok | ok |
| [path-terminal-escape](../corpus/cases/path-terminal-escape.json) | ok | ok | ok | contained | contained | ok | ok |
| [path-unc](../corpus/cases/path-unc.json) | ok | ok | contained | contained | contained | ok | ok |
| [path-unicode-extra-field](../corpus/cases/path-unicode-extra-field.json) | ok | ok | ok | contained | contained | ok | ok |
| [path-windows-device](../corpus/cases/path-windows-device.json) | ok | ok | ok | ok | ok | ok | ok |
| [path-windows-dotdot-space](../corpus/cases/path-windows-dotdot-space.json) | ok | ok | ok | ok | ok | ok | ok |
| [path-windows-stream](../corpus/cases/path-windows-stream.json) | ok | ok | ok | ok | ok | ok | ok |
| [path-windows-trailing-dot](../corpus/cases/path-windows-trailing-dot.json) | ok | ok | ok | ok | ok | ok | ok |

# Contributing

## A first contribution

Add one case to the corpus: one JSON file, usually about ten lines. [corpus/README.md](corpus/README.md) explains the fields. These are missing:

- a name with a right-to-left override character (`U+202E`), as in `photo\u202egpj.exe`: decide what should happen, and say why
- a valid archive with 70,000 empty entries and a zip64 end record
- a directory entry that has data

If the case shows a problem in another package that is not public, report it to that project first and leave it out of the pull request.

## Working on it

```sh
npm ci && npm test
```

There is no build step. The library is `index.js`, `lib/names.js` and `lib/reader.js`; read [docs/design.md](docs/design.md) first.

- A bug fix comes with a case or a test that fails without it.
- No dependencies, and nothing from the list of things [left out on purpose](docs/migrating.md#left-out-on-purpose), please. Open an issue first if you disagree.
- Changes to `lib/` or `index.js`: also run `node scripts/fuzz.js 60`.
- It has to work on Node 20.15, 22.2 and later.

## Releasing (maintainers)

1. Update `CHANGELOG.md` and the version in `package.json`, run `node corpus/run.js --markdown > docs/results.md`, commit.
2. Push a tag `vX.Y.Z`. `.github/workflows/publish.yml` runs all of `ci.yml` and publishes with npm Trusted Publishing only if every job on Linux, macOS and Windows passed.

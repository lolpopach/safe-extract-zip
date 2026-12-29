# Security

Report a problem in private with "Report a vulnerability" in the Security tab of this repository. Please do not open an issue for it.
An archive, or a case file for [corpus/](corpus/README.md), is the most useful thing to include.

In scope: anything that breaks a promise in the [threat model](docs/design.md#what-it-promises). For example, an archive that writes or links outside
`dir`, that gets past a limit, or that makes the promise never settle. The [exceptions](docs/design.md#what-it-does-not-promise) listed below it are known.

Problems in the other packages the corpus runs belong to those projects. Report them there, not here.

Only the latest version gets fixes.

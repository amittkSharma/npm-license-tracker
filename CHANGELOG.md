# Changelog

All notable changes to this project will be documented in this file. See [commit-and-tag-version](https://github.com/absolute-version/commit-and-tag-version) for commit guidelines.

## [4.1.5](https://github.com/amittkSharma/npm-license-tracker/compare/v4.1.4...v4.1.5) (2026-12-31)


### Bug Fixes

* read versions with build metadata ([cdc556f](https://github.com/amittkSharma/npm-license-tracker/commit/cdc556ff867f929cb0f102353fb5accfbefbf53f))

## [4.1.4](https://github.com/amittkSharma/npm-license-tracker/compare/v4.1.3...v4.1.4) (2026-12-30)


### Bug Fixes

* a comment line inside pnpm-workspace.yaml's packages list no longer ends it ([0bfc76c](https://github.com/amittkSharma/npm-license-tracker/commit/0bfc76c516eac91e61085969f0dbd4e883bf19e9))

## [4.1.3](https://github.com/amittkSharma/npm-license-tracker/compare/v4.1.2...v4.1.3) (2026-12-30)


### Bug Fixes

* no DEP0187 deprecation warning on Node 24 ([61cc347](https://github.com/amittkSharma/npm-license-tracker/commit/61cc3472cd02e108cdcdcddeb10f9c631f8f3103))

## [4.1.2](https://github.com/amittkSharma/npm-license-tracker/compare/v4.1.1...v4.1.2) (2026-12-30)


### Bug Fixes

* a dependency label drops only a leading ^ or ~ ([12e9433](https://github.com/amittkSharma/npm-license-tracker/commit/12e943300bf84dea9c034d5eba645543e80b0376))
* excludePackages "baz" no longer hides an unused "bazooka" clarification ([f057bb0](https://github.com/amittkSharma/npm-license-tracker/commit/f057bb0bdf2409da5c77b185db2f6a01aacddd16))

## [4.1.1](https://github.com/amittkSharma/npm-license-tracker/compare/v4.1.0...v4.1.1) (2026-12-30)


### Bug Fixes

* the same JSON on every run for Yarn Plug'n'Play projects ([beb2ec7](https://github.com/amittkSharma/npm-license-tracker/commit/beb2ec75af1ee5f1e483c52eb6353acec4d9b4c8))

## [4.1.0](https://github.com/amittkSharma/npm-license-tracker/compare/v4.0.0...v4.1.0) (2026-12-23)


### Features

* add --ci and --noLicenseFiles; print a plain-text summary ([fe716f5](https://github.com/amittkSharma/npm-license-tracker/commit/fe716f5e9c768654dce05db64621764df6637a4d))
* name the packages that pass a license policy only on a guess ([7358a62](https://github.com/amittkSharma/npm-license-tracker/commit/7358a6223b0f4a383505a6a43a4a47d2bbeff17b))
* read options from license-tracker.json or package.json ([f9db5ce](https://github.com/amittkSharma/npm-license-tracker/commit/f9db5cea59aedc1a672acd0a502d6ad52bcd5e02))
* ready-made license lists for --failOn and --onlyAllow ([a592ccf](https://github.com/amittkSharma/npm-license-tracker/commit/a592ccfc5e11d292f9dfeede90259adbf5db360c))
* warn about clarifications that match no installed package ([c8e1cce](https://github.com/amittkSharma/npm-license-tracker/commit/c8e1ccedd7ba99486bea22994fee09b056c2cc94))


### Bug Fixes

* --production follows every workspace member; members are not listed ([d3acccf](https://github.com/amittkSharma/npm-license-tracker/commit/d3acccf0b56705aaede61961d0c0e6226fc87850))
* a README is the license file only when it contains license text ([d758a2b](https://github.com/amittkSharma/npm-license-tracker/commit/d758a2beda082471b61d4d669373748f344de1bb))
* direct dependencies and package manager in monorepos and member runs ([b206f01](https://github.com/amittkSharma/npm-license-tracker/commit/b206f01857b12287d65a5fc23a5f06b4a91f4aff))
* honest --allowIncomplete warning; install hint per package manager ([08f6c24](https://github.com/amittkSharma/npm-license-tracker/commit/08f6c242006fa2d4674d576cb86401b3f6cf1a1f))
* no double brackets around a license expression in policy messages ([7a66a1b](https://github.com/amittkSharma/npm-license-tracker/commit/7a66a1b6d32fed3c3900893bf5bbe3b325cdc117))
* refuse an empty failOn or onlyAllow list in a config file ([e6927df](https://github.com/amittkSharma/npm-license-tracker/commit/e6927df01e6ca9a6481fe3f8854ec482a4046264))
* report installed peer dependencies in member runs and pnpm projects ([e642343](https://github.com/amittkSharma/npm-license-tracker/commit/e64234384ba60ffcfc90cfad0db99dfb4af64e13))
* the same report on every run when a version is installed twice ([be8ec30](https://github.com/amittkSharma/npm-license-tracker/commit/be8ec30c510b91ec3ca31eab1ecdd21d7f82e87c))

## [4.0.0](https://github.com/amittkSharma/npm-license-tracker/compare/v3.0.2...v4.0.0) (2026-10-05)

Version 3.1.0 was tagged the same day but never published to npm; its changes are part of 4.0.0.
Read the [migration guide](https://github.com/amittkSharma/npm-license-tracker/blob/master/docs/migration-3-to-4.md)
before upgrading.

### ⚠ BREAKING CHANGES

* **Node.js 20 or newer** is required.
* **One new output folder per run:** `npm_licenses/<package>_<YYYY-MM-DD_HH-mm-ss>/`. Nothing is overwritten; the CLI
  prints `Output folder: <path>` and `run()` resolves with `{ outputFolder }`.
* **License files** are copied to `<run folder>/licenses/<name>@<version>`, so two versions of a package no longer
  overwrite each other.
* **Report content:** missing values read `No information found` instead of `<<Default …>>`; the real `author` name
  and email are reported; the scanned project itself is no longer listed; `licenses` is always a string
  (`MIT OR ISC`).
* **`dependencyType`** is `direct` (was `immediate`) or `transitive`, decided by install location, so it is correct
  for every version-range style, aliases and symlinked installs.
* **CSV** has the same 10 columns as the JSON (adds `dependencyType`), plus `package manager` and
  `package manager version`.
* **Errors:** the CLI exits `1` on failure and prints `Error: <reason>` to stderr; `run()` returns a promise that
  rejects on failure and when `path` is missing.
* **Incomplete scans fail:** if a dependency is not installed or cannot be read, nothing is written and the exit
  code is `1` (`--allowIncomplete` writes the report anyway, with a warning).
* License scanning moved from the unmaintained `license-checker` to its maintained fork
  `license-checker-rseidelsohn`.

### Features

* **npm, Yarn classic, Yarn Berry (`node_modules` and Plug'n'Play) and pnpm** are read natively. Every report records
  the package manager and its version.
* **New reports:** self-contained HTML (search, filter, sort, license viewer), JUnit XML (for Azure DevOps and other
  CI) and Markdown. Choose them with `--format html,junit,markdown` or `--format all`, or with `--isHtml`,
  `--isJunit` and `--isMarkdown`.
* **License policy:** `--failOn` and `--onlyAllow` exit `1` after the report is written. `--onlyAllow` understands
  SPDX `AND` / `OR` expressions.
* **Filtering:** `--production`, `--excludePrivatePackages` and `--excludePackages`.
* `--clarificationsFile` states licenses the scanner cannot detect; `--outputDir` writes the results outside the
  project.
* TypeScript types are included.

### Bug Fixes

* The JSON report failed to write with current `fs-extra`; it is now written, 2-space indented.
* Projects without `devDependencies` no longer crash.
* A CSV path that contains the text `json` is no longer mangled.
* CSV cells that start with `=`, `+`, `-` or `@` get a leading `'`, so spreadsheets do not run them as formulas.

## [3.0.2](https://github.com/amittkSharma/npm-license-tracker/compare/v3.0.1...v3.0.2) (2026-06-15)


### Bug Fixes

* add the versionrc file ([9792dc8](https://github.com/amittkSharma/npm-license-tracker/commit/9792dc806c6a807633993e734339a1dba0440d4b))

## 3.0.1 (2026-06-15)

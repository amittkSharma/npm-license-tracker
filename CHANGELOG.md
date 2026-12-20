# Changelog

All notable changes to this project will be documented in this file. See [commit-and-tag-version](https://github.com/absolute-version/commit-and-tag-version) for commit guidelines.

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

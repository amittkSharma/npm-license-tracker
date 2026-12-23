# npm-license-tracker

[![npm version](https://img.shields.io/npm/v/npm-license-tracker.svg)](https://www.npmjs.com/package/npm-license-tracker)
[![npm downloads](https://img.shields.io/npm/dm/npm-license-tracker.svg)](https://www.npmjs.com/package/npm-license-tracker)
[![license](https://img.shields.io/npm/l/npm-license-tracker.svg)](LICENSE)

A license report for every package your project installs, from one command.

npm-license-tracker reads your installed dependencies and writes the result as JSON, plus CSV, HTML, Markdown or
JUnit if you ask for them. It copies each package's license file next to the report, so you keep the evidence and
not just a list of names. In a build pipeline it can fail the build on a license you don't accept.

It works with npm, Yarn (classic and Berry, including Plug'n'Play) and pnpm, and with monorepos. It runs offline and
never modifies your project.

![The HTML report: totals, a breakdown by license, and a searchable table of every package](https://raw.githubusercontent.com/amittkSharma/npm-license-tracker/master/docs/images/html-report.png)

> Upgrading from 3.x? Some file locations and report details changed in 4.0. The
> [migration guide](https://github.com/amittkSharma/npm-license-tracker/blob/master/docs/migration-3-to-4.md)
> lists them.

## Contents

- [Quick start](#quick-start)
- [In a build pipeline](#in-a-build-pipeline)
- [Everyday tasks](#everyday-tasks)
- [Options](#options)
- [Configuration file](#configuration-file)
- [Package managers and monorepos](#package-managers-and-monorepos)
- [Reading the report](#reading-the-report)
- [Using it from code](#using-it-from-code)
- [Questions](#questions)

## Quick start

Install your dependencies the usual way (`npm ci`, `yarn install`, `pnpm install`), then run this in the project
folder:

```sh
npx npm-license-tracker --path . --format all
```

Here is the output for a small web shop project:

```text
Output folder: /home/me/demo-shop/npm_licenses/demo-shop_2026-12-21_13-44-47
Wrote: json, csv, html, junit, markdown
License files: 188 copied; 3 packages have none
Packages: 191 (10 direct, 181 transitive), installed with npm 7 or newer
Licenses: MIT 156, Apache-2.0 14, ISC 9, BSD-2-Clause 6, BSD-3-Clause 2, CC-BY-4.0 1, MIT AND Zlib 1, MIT OR GPL-3.0-or-later 1, 1 more
Policy: not checked (no --failOn or --onlyAllow rule)
```

Every run gets its own folder, so earlier results are never overwritten:

```text
npm_licenses/
└── demo-shop_2026-12-21_13-44-47/
    ├── npm_licenses.json        the full report
    ├── npm_licenses.html        search, filter and sort; opens license files in a side panel
    ├── npm_licenses.md          for a wiki page or a pull request
    ├── npm_licenses.csv         for Excel
    ├── npm_licenses.junit.xml   for the test results view of your CI
    └── licenses/                one copy of each package's license file
```

Open `npm_licenses.html` in a browser to look around. Add `npm_licenses/` to your `.gitignore`.

You need Node.js 20 or newer. To install the command instead of using `npx`:

```sh
npm install -g npm-license-tracker
npm-tracker --path .
```

## In a build pipeline

Two options do most of the work in CI (both can also live in a [configuration file](#configuration-file)):

- `--onlyAllow` or `--failOn` turns the report into a check. The build fails (exit code 1) when a package's
  license isn't on your list, or is on your block list. The reports are written first, so you can still see why.
- `--ci` writes the reports straight into `npm_licenses/` (or `--outputDir`) instead of a new dated folder, so their
  path is the same on every run, and it skips the license file copies. Each run replaces the previous reports; any
  other files in that folder are left alone.

```sh
npx npm-license-tracker --path . --ci --production --format junit,html \
  --onlyAllow "MIT;ISC;BSD-2-Clause;BSD-3-Clause;Apache-2.0"
```

When a package breaks the rule, the output ends like this, and the same list is shown at the top of the HTML report:

```text
Policy: failed, 2 packages
Error: License policy violated by 2 package(s):
  caniuse-lite:1.0.30001835 (CC-BY-4.0): not allowed by the onlyAllow list
  pako:1.0.11 (MIT AND Zlib): not allowed by the onlyAllow list
```

![The HTML report of a failed policy check, listing the two packages that broke the rule](https://raw.githubusercontent.com/amittkSharma/npm-license-tracker/master/docs/images/policy-failure.png)

License expressions are evaluated properly. `MIT OR GPL-3.0` passes `--onlyAllow MIT`, because `OR` means you may
choose. `MIT AND Zlib` does not, because both licenses apply. `--failOn` is stricter: a blocked license anywhere in
the expression fails the check.

Run twice on an unchanged project, the tool writes the same JSON, byte for byte, so a diff of that file shows only
real changes.

### Ready-made license lists

Instead of typing every license id, use a preset. Presets start with `@` and mix freely with your own ids:

```sh
npx npm-license-tracker --path . --onlyAllow "@permissive;Python-2.0"
npx npm-license-tracker --path . --failOn "@strong-copyleft;@unknown"
```

| Preset             | Licenses                                                                                              |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| `@permissive`      | MIT, MIT-0, ISC, BSD-2-Clause, BSD-3-Clause, 0BSD, Apache-2.0, BlueOak-1.0.0, Zlib, Unlicense, CC0-1.0, Python-2.0 |
| `@weak-copyleft`   | LGPL-2.0, LGPL-2.1, LGPL-3.0, MPL-1.1, MPL-2.0, EPL-1.0, EPL-2.0, CDDL-1.0, CDDL-1.1                   |
| `@strong-copyleft` | GPL-1.0, GPL-2.0, GPL-3.0, AGPL-1.0, AGPL-3.0, EUPL-1.1, EUPL-1.2                                      |
| `@unknown`         | UNKNOWN, UNLICENSED, No information found                                                              |

The GPL, LGPL and AGPL entries also match their `-only` and `-or-later` forms (and the older `GPL-2.0+`). A misspelled
preset stops the run with an error instead of quietly matching nothing. `npm-tracker --help` prints the same lists.

The lists only change in a major release, so an update never loosens your policy behind your back. CC-BY-4.0 is left
out of `@permissive` on purpose: it is a content license with attribution terms, and you should decide on it yourself.
The presets are a common starting point, not legal advice.

### GitHub Actions

```yaml
- run: npm ci
- run: npx npm-license-tracker --path . --ci --production --format html,markdown --onlyAllow "@permissive"
- uses: actions/upload-artifact@v4
  if: always()
  with:
    name: license-report
    path: npm_licenses
```

### Azure DevOps

The JUnit file puts every package in the Tests tab, with the rule breakers as failed tests.

```yaml
steps:
  - script: npx npm-license-tracker --path "$(Build.SourcesDirectory)" --ci --production --format html,junit --onlyAllow "@permissive"
    displayName: License audit

  - task: PublishTestResults@2
    condition: succeededOrFailed()
    inputs:
      testResultsFormat: JUnit
      testResultsFiles: npm_licenses/npm_licenses.junit.xml
      testRunTitle: License audit

  - task: PublishPipelineArtifact@1
    condition: succeededOrFailed()
    inputs:
      targetPath: npm_licenses
      artifact: license-report
```

Keep `succeededOrFailed()` on the publishing steps. When the check fails, the first step exits with 1, and that is
exactly when you want the report.

If you need the license texts as evidence, for an audit or a product release, leave out `--ci` and publish the whole
run folder: the HTML report reads the `licenses/` folder next to it.

## Everyday tasks

Only what ships to production (no devDependencies, and nothing that only they pull in):

```sh
npx npm-license-tracker --path . --production --format html,markdown
```

Keep the results outside the project, for example in a read-only checkout:

```sh
npx npm-license-tracker --path . --outputDir ../license-results --format all
```

Reports only, without copying the license files:

```sh
npx npm-license-tracker --path . --noLicenseFiles --format csv
```

Leave out your own internal packages:

```sh
npx npm-license-tracker --path . --excludePrivatePackages --excludePackages "my-internal-lib;legacy-tool@2"
```

`--excludePackages` takes full names, optionally with a major version (`lodash@4`) or an exact one
(`react@18.2.0`). It doesn't match scopes: `@types` won't exclude every `@types/*` package.

State a license the tool can't work out (see [UNKNOWN and guessed licenses](#unknown-and-guessed-licenses)):

```json
{ "some-package@1.2.3": { "licenses": "MIT" } }
```

```sh
npx npm-license-tracker --path . --clarificationsFile clarifications.json
```

Keys are `name@version`. A range such as `pako@^1.0.0` also works, but prefer exact versions: an exact
key stops applying when the package is upgraded, so you look at the new version's license again instead of
carrying the old answer forward. An entry that matches nothing installed (a typo, or a version you have
since upgraded away from) is reported, and the run carries on:

```text
Warning: clarification "left-pad@1.3.0" matched no installed package; remove it, or check the name and version
```

On the command line the path is relative to the folder you run the command from; in a
[configuration file](#configuration-file) it is relative to that file.

## Options

| Option                          | What it does                                                                                                        |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `--path <folder>`               | The project to scan, the folder with `package.json`. Required.                                                      |
| `--config <file>`               | Read options from this file. Without it, a [configuration file](#configuration-file) in the project is used if there is one. |
| `--no-config`                   | Ignore any configuration file.                                                                                      |
| `--format <list>`               | Reports to write besides the JSON: `csv`, `html`, `junit`, `markdown`, or `all`. Example: `--format html,csv`.     |
| `--outputDir <folder>`          | Where the results go. Default: `npm_licenses` inside the project.                                                   |
| `--ci`                          | Write the reports straight into the output folder (same path every run) and don't copy license files.               |
| `--noLicenseFiles`              | Don't copy the license files. The reports are the same.                                                             |
| `--production`                  | Leave out devDependencies and anything only they need. Installed peer dependencies stay in, as they load at run time. |
| `--failOn <list>`               | Exit with 1 if any package has one of these licenses. Example: `"GPL-3.0;AGPL-3.0"` or `"@strong-copyleft"`.        |
| `--onlyAllow <list>`            | Exit with 1 unless every package's license is covered by this list. Example: `"@permissive;Python-2.0"`.            |
| `--excludePrivatePackages`      | Leave out packages marked `"private": true`.                                                                        |
| `--excludePackages <list>`      | Leave out packages by name: `name`, `name@major` or `name@version`, separated by `;`.                               |
| `--clarificationsFile <file>`   | A JSON file with licenses for packages the tool can't identify.                                                     |
| `--allowIncomplete`             | Write the report even if some dependencies are missing or unreadable. A warning lists them.                         |
| `--isExcel`, `--isHtml`, `--isJunit`, `--isMarkdown` | Older names for `--format csv`, `html`, `junit` and `markdown`. They still work.                 |

`--format` takes a comma-separated list; `--failOn`, `--onlyAllow` and `--excludePackages` use `;`. License names in
`--failOn` and `--onlyAllow` are compared without regard to case.

### Exit codes

The command exits with 0 when everything went well, and with 1 in three cases. The message tells you which one:

1. A `--failOn` or `--onlyAllow` rule was broken. The reports are written before the check, so they are there to look at.
2. The scan is incomplete: a dependency isn't installed, or can't be read. Nothing is written, because a report that
   silently leaves packages out is worse than none. The message names the missing packages and the install command for
   your package manager. `--allowIncomplete` writes the report anyway.
3. Something else went wrong, such as a wrong path, a folder that can't be written, or a broken `package.json`.

## Configuration file

Once a project has settled on its rules, put them in a file next to `package.json` instead of repeating them in every
pipeline. Name it `license-tracker.json`:

```json
{
  "production": true,
  "format": ["html", "junit"],
  "onlyAllow": ["@permissive", "Python-2.0"],
  "excludePackages": ["my-internal-lib"],
  "clarificationsFile": "licenses/clarifications.json"
}
```

Or, if you would rather not add a file, put the same object under a `"licenseTracker"` key in `package.json`. Having
both is an error, so there is never a doubt about which one counts.

The command then needs only the path:

```sh
npx npm-license-tracker --path . --ci
```

The first line of the summary says which file was read, and the policy line says where the rules came from:

```text
Config: license-tracker.json
...
Policy: passed (rules from license-tracker.json)
```

How it works:

- **Options:** `format` (a list, or `"all"`), `outputDir`, `ci`, `licenseFiles`, `production`, `failOn`, `onlyAllow`,
  `excludePrivatePackages`, `excludePackages`, `clarificationsFile` and `allowIncomplete`. They mean the same as the
  command-line options; lists are JSON arrays rather than `;`-separated text. `path` can't be set here.
- **Command line wins.** An option given on the command line replaces the file's value, lists included:
  `--onlyAllow MIT` replaces the file's whole `onlyAllow` list. One limit: a `true` in the file can't be turned off from
  the command line. Use `--no-config`, or `--config` with another file, for that.
- **Where it is looked for:** in the `--path` folder, then, for a workspace member, in the workspace root. Never
  further up, so a stray file in your home folder can't change a scan. `--config <file>` names a file directly.
- **Relative paths** (`outputDir`, `clarificationsFile`) are relative to the configuration file, so the result is the
  same from whichever folder you run the command.
- **Checked strictly.** A misspelled option, a wrong type or broken JSON stops the run before anything is scanned:

  ```text
  Error: license-tracker.json: unknown option "onlyallow". Did you mean "onlyAllow"? ...
  ```

  An empty `failOn` or `onlyAllow` list is refused too, because it would switch the license check off without a word.

**Who can change the rules.** The file lives in the repository, so anyone who can change the code can also widen
`onlyAllow` or add `allowIncomplete`, and the check would still pass. If the check guards your releases, make changes to
it need a review. On GitHub, add a line to `.github/CODEOWNERS` and turn on "Require review from Code Owners" in the
branch protection rule for your main branch:

```text
/license-tracker.json  @your-org/legal-reviewers
/package.json          @your-org/legal-reviewers
```

`package.json` is listed because it can hold the same settings. It changes often, so if that is too many reviews, use
`license-tracker.json` and drop the `package.json` line: adding a `"licenseTracker"` key next to an existing
`license-tracker.json` stops the run with an error, so the rules can't be swapped that way. Azure Repos has the same idea as "Automatically included
reviewers" in a branch policy. Alternatively, keep the rules out of the repository: run the pipeline with `--no-config`
and the options on the command line, or with `--config` pointing to a file the pipeline owns.

From code, `run()` reads a configuration file only when you ask: `config: true` to look for one, or
`config: "path/to/file.json"`.

## Package managers and monorepos

| Package manager                                    | Supported  |
| -------------------------------------------------- | ---------- |
| npm                                                | Yes        |
| Yarn classic (1.x)                                 | Yes        |
| Yarn 2 and later, `node_modules` or Plug'n'Play    | Yes        |
| pnpm, default or `hoisted` layout                  | Yes        |
| Bun                                                | Not tested |

There is nothing to configure. The tool reads files to see how the dependencies were installed (it never runs a
package manager) and records what it found in every report. If `package.json` has a `packageManager` field, such as
`"pnpm@9.15.9"`, you get that exact version; pnpm also records its own. Otherwise you see what the lockfile reveals,
for example `Yarn 4.x (Berry)`.

**Monorepos.** Run the tool in the workspace root. It finds the members from `workspaces` in `package.json` or from
`pnpm-workspace.yaml`. Members are your own code, so they aren't listed as dependencies; the summary just counts them
(`Workspace members: 50, not listed (your own code)`). What the members depend on is reported, and `--production`
follows the dependencies of every member, not only the root's. That matters when the root `package.json` holds nothing
but tooling.

You can also run it inside a single member to report only that member. The package manager is then taken from the
workspace root. With Yarn Plug'n'Play, run it in the root, which is where Yarn keeps its install data.

## Reading the report

Each package has the same ten fields in every format. From the JSON:

```json
"express:4.22.3": {
  "package name": "express",
  "licenses": "MIT",
  "download url": "https://github.com/expressjs/express",
  "license file": "/home/me/demo-shop/node_modules/express/LICENSE",
  "publisher": "TJ Holowaychuk",
  "description": "Fast, unopinionated, minimalist web framework",
  "programming language": "JavaScript",
  "package version": "4.22.3",
  "publisher contact information": "tj@vision-media.ca",
  "dependencyType": "direct"
}
```

`direct` means your `package.json` asks for the package, in any of `dependencies`, `devDependencies`,
`optionalDependencies` or `peerDependencies`. In a monorepo, a member's `package.json` counts too. Everything else is
`transitive`: it came in through another package.

The package manager and its version sit next to the package list in the JSON, and in two extra columns in the CSV.

In the HTML report, click a license file to read it in a side panel. Keep `npm_licenses.html` next to its `licenses/`
folder so the panel can find the files. With `--ci` or `--noLicenseFiles` there are no copies; the column then shows the
file name marked "(not copied)", and you can still copy its full path.

![The license viewer: the MIT license of react-dom, opened from the report](https://raw.githubusercontent.com/amittkSharma/npm-license-tracker/master/docs/images/license-viewer.png)

### UNKNOWN and guessed licenses

- `UNKNOWN`: the package states no license and has no license file. Check it yourself, then record the answer in a
  clarifications file.
- A trailing `*`, as in `BSD*`: the package didn't give a standard license name, so the license was recognised from
  its license text. Policies treat `MIT*` like `MIT`, but a guess can be wrong or can miss a second license. Whenever a
  guess is what let a package pass, the summary lists it under `Check by hand`.
- `No information found`: the package doesn't provide that detail (an author, a repository).
- `none` as the license file: no license file was found. A README only counts as the license file when it contains the
  license text, not when it merely names the license.

## Using it from code

```js
const { run, LicensePolicyError } = require("npm-license-tracker");

try {
  const { outputFolder } = await run({
    path: "/path/to/project",
    formats: ["html", "markdown"], // or "all"
    production: true,
    failOn: ["GPL-3.0"],
    // ci: true,            same as --ci
    // licenseFiles: false, same as --noLicenseFiles
    // config: true,        read license-tracker.json; options given here win
  });
  console.log(`Reports are in ${outputFolder}`);
} catch (err) {
  // the reports are written before the policy is checked, so they exist here too
  if (err instanceof LicensePolicyError) console.error(err.violations, err.outputFolder);
  else throw err;
}
```

`run()` returns a promise that rejects on any failure, so `await` it or add a `.catch()`. TypeScript types are
included. The older `require("npm-license-tracker/src")` still works.

## Questions

**Does it change my project?** No. It only reads, and it writes into a single output folder: by default a new dated
folder under `npm_licenses/`, with `--ci` the `npm_licenses/` folder itself, where it replaces only its own
`npm_licenses.*` files.

**Does it need a network connection?** No, and the HTML report doesn't load anything from the web either.

**Is the HTML report safe to share?** It is one self-contained file. Keep in mind that the license file column shows
paths from the machine that ran the scan.

**Is the CSV safe to open in Excel?** Yes. Package descriptions come from whoever published the package, and Excel
would treat a cell that starts with `=`, `+`, `-` or `@` as a formula. Such cells get a leading `'`, so they stay text.

**Which systems is it tested on?** macOS with Node.js 20 and 22. Linux and Windows should work, since all path
handling goes through Node.js, but they haven't been tested yet.

**How do I know the numbers are right?** They have been compared with independent sources on real projects: what the
package manager says is installed, the files on disk, and a separate implementation of the policy rules. The
[verification notes](https://github.com/amittkSharma/npm-license-tracker/blob/master/docs/verification.md) describe
what was compared and what turned up.

## Further reading

- [Documentation index](https://github.com/amittkSharma/npm-license-tracker/blob/master/docs/README.md)
- [How the results are verified](https://github.com/amittkSharma/npm-license-tracker/blob/master/docs/verification.md)
- [Architecture](https://github.com/amittkSharma/npm-license-tracker/blob/master/docs/architecture.md), for contributors
- [Migrating from 3.x to 4.0](https://github.com/amittkSharma/npm-license-tracker/blob/master/docs/migration-3-to-4.md)
- [Changelog](https://github.com/amittkSharma/npm-license-tracker/blob/master/CHANGELOG.md)

## Contributing

Issues and pull requests are welcome. To work on the code:

```sh
npm install
npm run build       # compiles to dist/
npm run lint        # Biome
npm run typecheck
npm test
```

Changes to the license presets, the dependencies or the publishing setup are reviewed by the maintainer (see
[`.github/CODEOWNERS`](.github/CODEOWNERS)), because they affect everyone who uses the package.

## License

[MIT](LICENSE)

import fs, { existsSync, readFileSync } from 'node:fs';
import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import {
  findScanGaps,
  IncompleteScanError,
  type Manifest,
  productionPackages,
  type ScanGap,
} from './completeness';
import { completeScan, type ScanDirectory } from './completion';
import { loadConfig } from './config';
import * as exceptions from './exceptions';
import { FORMATS, type Format, selectFormats } from './formats';
import {
  installedCopies,
  preferredCopy,
  readJsonOrUndefined,
  realPath,
  resolveInstalled,
  samePlaceIn,
} from './fs-utils';
import {
  describePackageManager,
  detectPackageManager,
  installCommand,
  type PackageManagerInfo,
} from './package-manager';
import { scanPnp } from './pnp';
import {
  checkLicensePolicy,
  expandPresets,
  LicensePolicyError,
  type PolicyViolation,
} from './policy';
import { mapLimit } from './pool';
import { licenseFileName, type ReportMeta, runFolderName, summarize } from './report-model';
import type {
  DeclaredDependency,
  LicenseInfo,
  LicenseMap,
  LicenseReport,
  PackageEntry,
  ProjectInfo,
  RunOptions,
  RunResult,
} from './types';
import { findWorkspaceMembers, findWorkspaceRoot } from './workspaces';
import { readVirtualFile } from './zip-fs';

const NO_INFO_FOUND = 'No information found';
const NO_FILE_FOUND = 'none';
const PLACEHOLDER_PREFIX = '<<Default';

// `publisher` and `email` are intentionally absent: license-checker fills them from the
// package's `author`, but a placeholder here would overwrite that real value.
const customFormat = {
  name: '<<Default Name>>',
  description: '<<Default Description>>',
  pewpew: '<<Should Never be set>>',
  licenses: '<<Default Licenses>>',
  version: '<<Default Version>>',
  licenseFile: 'none',
  licenseModified: 'no',
};

const fileOptions = {
  /** Parent of the per-run folders, inside the project */
  outputFolderName: 'npm_licenses',
  /** Sub-folder (inside the output folder) holding the copied license files */
  licensesFolderName: 'licenses',
  /** The reports are `<reportName>.<extension>`, in the output folder itself */
  reportName: 'npm_licenses',
};

/** license-checker's placeholder (or an empty value) means "not provided". */
const provided = <T>(value: T | undefined): T | undefined =>
  value === undefined ||
  value === '' ||
  (typeof value === 'string' && value.startsWith(PLACEHOLDER_PREFIX))
    ? undefined
    : value;

/** license-checker returns a string, or an array for packages with several licenses. */
export function normalizeLicenses(licenses: string | string[] | undefined): string {
  const list = ([] as (string | undefined)[]).concat(licenses).map(provided);
  const names = list.filter((l): l is string => !!l);
  return names.length ? names.join(' OR ') : NO_INFO_FOUND;
}

/** Accepts a list, or a `;`-separated string (the CLI form); anything else is an empty list. */
export function toList(value: unknown): string[] {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(';') : [];
  return items.map((item) => String(item).trim()).filter(Boolean);
}

/** The subset of license-checker-rseidelsohn's init() options we use. */
interface InitOpts {
  start: string;
  json: boolean;
  customFormat: Record<string, string>;
  production?: boolean;
  excludePrivatePackages?: boolean;
  excludePackages?: string;
  clarificationsFile?: string;
}

type ScanOptions = Pick<
  RunOptions,
  'production' | 'excludePrivatePackages' | 'excludePackages' | 'clarificationsFile'
>;

/**
 * Fails early, with a clear message, on a clarifications file license-checker would silently
 * ignore (unreadable/invalid JSON) or would answer by killing the process (a `checksum` mismatch).
 */
export function validateClarificationsFile(file: string): string[] {
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Cannot read clarifications file ${file}: ${err}`);
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new Error(`Clarifications file ${file} must be a JSON object keyed by "name@version"`);
  }
  for (const [key, entry] of Object.entries(data)) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error(`Clarifications file ${file}: entry "${key}" must be an object`);
    }
    if ('checksum' in entry) {
      throw new Error(
        `Clarifications file ${file}: entry "${key}" uses "checksum", which is not supported (a mismatch would terminate the process); remove it`,
      );
    }
  }
  return Object.keys(data);
}

/**
 * The scanner's exclusion rule, for a clarification key: `name` matches that package only (not `name-other`),
 * `name@4` or `name@4.1.0` match the versions that start with it.
 */
const isExcludedBy = (pattern: string, name: string, key: string): boolean =>
  pattern.lastIndexOf('@') > 0 ? key.startsWith(pattern) : name === pattern;

/**
 * The scanner silently ignores a clarification that matches nothing, so a mistyped name, or a
 * version left behind by an upgrade, would quietly stop correcting a license. Each one is reported.
 */
export function warnUnusedClarifications(
  keys: string[],
  installed: Iterable<string>,
  excludePackages: string[],
): void {
  const exact = new Set(installed);
  const names = new Set([...exact].map((key) => key.slice(0, key.lastIndexOf('@'))));
  for (const key of keys) {
    const at = key.lastIndexOf('@');
    const name = at > 0 ? key.slice(0, at) : key;
    const version = at > 0 ? key.slice(at + 1) : '';
    if (excludePackages.some((pattern) => isExcludedBy(pattern, name, key))) {
      console.warn(
        `Warning: clarification "${key}" applies to a package left out by excludePackages, so it has no effect`,
      );
      continue;
    }
    // ponytail: a range key ("pako@^1.0.0") counts as used when any version of the package is
    // installed; checking the range itself needs semver, which is kept out of the dependencies
    const used = /^\d+\.\d+\.\d+([-+].*)?$/.test(version) ? exact.has(key) : names.has(name);
    if (!used) {
      console.warn(
        `Warning: clarification "${key}" matched no installed package; remove it, or check the name and version`,
      );
    }
  }
}

export async function findLicenses(path: string, scan: ScanOptions = {}): Promise<LicenseMap> {
  const options: InitOpts = { json: true, start: path, customFormat };
  if (scan.production) options.production = true;
  if (scan.excludePrivatePackages) options.excludePrivatePackages = true;
  const excluded = toList(scan.excludePackages);
  if (excluded.length) options.excludePackages = excluded.join(';');
  // validated once by findLicensesInfo: this runs for every package folder in pnpm and Plug'n'Play projects
  if (scan.clarificationsFile) options.clarificationsFile = resolve(scan.clarificationsFile);
  // license-checker-rseidelsohn is ESM-only; a dynamic import() loads it from our CommonJS build
  // on every supported Node version (a plain require() only works on Node >= 20.19).
  const { init } = await import('license-checker-rseidelsohn');
  return withQuietExistsSync(
    () =>
      new Promise((resolve, reject) => {
        init(options, (err, licenseMap) => {
          // a project with no dependencies (or a name npm rejects, such as "My App") has nothing to report
          if (err && /No packages found/.test(String(err))) {
            resolve({});
            return;
          }
          if (err) {
            reject(new Error(exceptions.ErrorInReadingNpmPackages(path, err)));
            return;
          }
          resolve(licenseMap as unknown as LicenseMap);
        });
      }),
  );
}

let quietScans = 0;
let realExistsSync: typeof fs.existsSync | undefined;

/**
 * license-checker-rseidelsohn 4.4.2 calls `fs.existsSync(undefined)` for a dependency it can't place (one
 * that isn't installed, or lives where it doesn't look). Node answers `false`, and from Node 24 also prints
 * a DEP0187 deprecation warning for it, which users would see on every such run. While a scan runs, a call
 * without a path gets the same `false` without the warning; any other call goes to Node untouched.
 * ponytail: patches the shared `fs` object for the duration of a scan; drop it once the scanner is upgraded
 * (its 6.x line needs Node 24).
 */
async function withQuietExistsSync<T>(scan: () => Promise<T>): Promise<T> {
  if (quietScans++ === 0) {
    const existsSync = fs.existsSync;
    realExistsSync = existsSync;
    fs.existsSync = (path) => path !== undefined && path !== null && existsSync(path);
  }
  try {
    return await scan();
  } finally {
    if (--quietScans === 0 && realExistsSync) fs.existsSync = realExistsSync;
  }
}

/**
 * Locations of the dependencies the project and its workspace members declare. A package is "direct" when it
 * is the one Node loads for a declared name from there (walking up `node_modules`, so hoisted packages count),
 * whatever version range was declared (`^`, `~`, `>=`, tags, aliases...). Compared by real path (pnpm, links).
 */
function declaredLocations(projects: Manifest[]): Set<string> {
  return new Set(
    projects.flatMap((p) =>
      p.declared.map((d) =>
        realPath(resolveInstalled(p.dir, d.name)?.dir ?? join(p.dir, 'node_modules', d.name)),
      ),
    ),
  );
}

/**
 * When one version is installed in several places, the scanner reads them concurrently and reports whichever
 * copy came last, so the paths (license file, and the location `direct` is decided by) changed between runs.
 * Each entry now names the same copy every time, see `preferredCopy`. Copies of one version are the same files.
 */
function withPreferredCopies(result: LicenseMap, copies: Map<string, string[]>): LicenseMap {
  return Object.fromEntries(
    Object.entries(result).map(([key, info]) => {
      const dirs = copies.get(key);
      if (!info.path || !dirs || dirs.length < 2) return [key, info];
      const to = preferredCopy(dirs);
      const file = info.licenseFile;
      if (realPath(info.path) === realPath(to)) return [key, info];
      const moved = file && file !== NO_FILE_FOUND ? samePlaceIn(file, info.path, to) : file;
      // ponytail: a copy that differs from its twin (patched by hand) keeps what the scanner read
      if (moved && moved !== NO_FILE_FOUND && !existsSync(moved)) return [key, info];
      return [key, { ...info, path: to, licenseFile: moved }];
    }),
  );
}

/** The opening words of a license text (not just its name): MIT, BSD, ISC, Apache, GPL family, MPL, Unlicense. */
const LICENSE_TEXT =
  /permission is hereby granted|redistribution and use in source and binary forms|permission to use, copy, modify|apache license,? version|gnu (?:affero |lesser |library )?general public license|mozilla public license|this is free and unencumbered software/i;

/**
 * The scanner falls back to the README when a package has no LICENSE file, so a README that only says
 * "License: MIT" was copied and counted as a license file. A README counts only if it holds license text.
 */
function licenseFileOf(info: LicenseInfo): string | undefined {
  const file = info.licenseFile;
  if (!file || file === NO_FILE_FOUND || !/^readme/i.test(basename(file))) return file;
  const data = existsSync(file) ? readFileSync(file) : readVirtualFile(file);
  const text = data ? Buffer.from(data).toString('utf8').replace(/\s+/g, ' ') : '';
  return LICENSE_TEXT.test(text) ? file : NO_FILE_FOUND;
}

export function getExtendedJson(
  path: string,
  json: LicenseMap,
  declared: DeclaredDependency[],
  rootKey?: string,
  packageManager?: PackageManagerInfo,
  members: Manifest[] = [],
): LicenseReport {
  const directLocations = declaredLocations([
    { dir: path, label: 'package.json', declared },
    ...members,
  ]);
  const entries = Object.keys(json)
    .filter((key) => key !== rootKey)
    .map((key): PackageEntry => {
      const info: LicenseInfo = json[key];
      const repoName = info.repository ? info.repository.replace('git+', '') : NO_INFO_FOUND;
      const name = provided(info.name);
      return {
        'package name': name ? name.replace(/[\\/]/g, '-') : NO_INFO_FOUND,
        licenses: normalizeLicenses(info.licenses),
        'download url': repoName,
        'license file': licenseFileOf(info),
        publisher:
          provided(info.publisher) ??
          (info.repository ? info.repository.split('/').slice(-2, -1)[0] : undefined) ??
          NO_INFO_FOUND,
        description: provided(info.description) ?? NO_INFO_FOUND,
        'programming language': 'JavaScript',
        'package version': provided(info.version) ?? NO_INFO_FOUND,
        'publisher contact information': provided(info.email) ?? repoName,
        dependencyType:
          (info.direct ??
          (info.path
            ? directLocations.has(realPath(info.path))
            : declared.some((d) => d.label === key)))
            ? 'direct'
            : 'transitive',
      };
    });

  const packages: Record<string, PackageEntry> = {};
  for (const entry of entries) {
    packages[`${entry['package name']}:${entry['package version']}`] = entry;
  }

  return { license: { path, ...(packageManager && { packageManager }), packages } };
}

async function writeFormat(
  format: Format,
  file: string,
  report: LicenseReport,
  meta: ReportMeta,
): Promise<void> {
  try {
    await writeFile(file, format.render(report, meta));
  } catch (err) {
    throw new Error(`Unable to generate the ${format.label} file due to ${err}`);
  }
}

/**
 * Creates `<parent>/<name>` and returns it. The name is claimed atomically (`mkdir` fails if it
 * exists), so a taken name gets `-2`, `-3`, ... and no run ever reuses or overwrites another's folder.
 */
export async function createRunFolder(parent: string, name: string): Promise<string> {
  await mkdir(parent, { recursive: true });
  for (let attempt = 1; ; attempt++) {
    const folder = join(parent, attempt === 1 ? name : `${name}-${attempt}`);
    try {
      await mkdir(folder);
      return folder;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
    }
  }
}

/** File names of every report a run can write (`npm_licenses.json`, `npm_licenses.csv`, ...). */
const reportFileNames = (): string[] =>
  ['json', ...FORMATS.map((f) => f.extension)].map((ext) => `${fileOptions.reportName}.${ext}`);

/**
 * Prepares `folder` to receive a run's reports directly (the `ci` option): creates it if needed and removes
 * the report files a previous run left, so a report this run does not write can never pass for a current one.
 * Only this tool's own report files are removed; the folder may hold other files (it may even be the project).
 */
export async function prepareFixedFolder(folder: string): Promise<string> {
  await mkdir(folder, { recursive: true });
  await Promise.all(reportFileNames().map((name) => rm(join(folder, name), { force: true })));
  return folder;
}

export async function writeReports(
  report: LicenseReport,
  formats: Format[],
  meta: ReportMeta,
  /** Where run folders are created; defaults to `<project>/npm_licenses` */
  outputDir?: string,
  /** Write into the output folder itself, replacing the previous reports, instead of a new run folder */
  fixedFolder = false,
): Promise<{
  destinationFolder: string;
  /** Settle when the optional reports are written; empty when none were requested. */
  extras: Promise<void>[];
}> {
  const parent = resolve(outputDir ?? join(report.license.path, fileOptions.outputFolderName));
  let destinationFolder: string;
  try {
    destinationFolder = fixedFolder
      ? await prepareFixedFolder(parent)
      : await createRunFolder(parent, runFolderName(meta.projectName, meta.generatedAt));
  } catch (err) {
    throw new Error(`${exceptions.ErrorInWritingFile(parent)} (${err})`);
  }
  console.log('Output folder:', destinationFolder);
  const reportFile = (extension: string) =>
    join(destinationFolder, `${fileOptions.reportName}.${extension}`);
  try {
    await writeFile(reportFile('json'), `${JSON.stringify(report, null, 2)}\n`);
  } catch (err) {
    throw new Error(`${exceptions.ErrorInWritingFile(reportFile('json'))} (${err})`);
  }
  // not awaited here, so the optional reports are written while the license files are copied
  const extras = formats.map((f) => writeFormat(f, reportFile(f.extension), report, meta));
  return { destinationFolder, extras };
}

/**
 * Maps output file name -> source license file. Files are always named `<name>@<version>`, so the
 * name is predictable and several versions of a package never overwrite each other.
 */
export function planLicenseFiles(packages: Record<string, PackageEntry>): {
  files: Record<string, string>;
  missing: string[];
} {
  const files: Record<string, string> = {};
  const missing: string[] = [];
  for (const key of Object.keys(packages)) {
    const pkg = packages[key];
    const licenseFile = pkg['license file'];
    if (!licenseFile || licenseFile === NO_FILE_FOUND) {
      missing.push(key);
    } else {
      files[licenseFileName(pkg)] = licenseFile;
    }
  }
  return { files, missing };
}

/** Copies a license file; one inside a Yarn zip archive (`x.zip/node_modules/y/LICENSE`) is read from it. */
async function copyLicenseFile(src: string, dest: string): Promise<void> {
  const data = existsSync(src) ? undefined : readVirtualFile(src);
  if (data) await writeFile(dest, data);
  else await copyFile(src, dest);
}

/**
 * License files copied at the same time. A file taken out of a Plug'n'Play zip archive is written with
 * `writeFile`, which keeps its file open across several steps; starting thousands at once fails with EMFILE
 * ("too many open files") where the limit is low (macOS defaults to 256 per process).
 */
const COPY_CONCURRENCY = 16;

export async function copyLicenseFiles(
  destinationFolder: string,
  files: Record<string, string>,
): Promise<void> {
  const entries = Object.entries(files);
  if (!entries.length) return; // no empty licenses/ folder
  const folder = join(destinationFolder, fileOptions.licensesFolderName);
  try {
    await mkdir(folder, { recursive: true });
    await mapLimit(entries, COPY_CONCURRENCY, ([name, src]) =>
      copyLicenseFile(src, join(folder, name)),
    );
  } catch (err) {
    throw new Error(`Error in copying files: ${err}`);
  }
}

/** Licenses listed by name in the console summary; the rest are counted. The reports list them all. */
const SUMMARY_LICENSES = 8;
const SUMMARY_GUESSES = 5;

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/**
 * The lines printed once a run has written everything: what was written, the license files, the packages,
 * the licenses and the policy result. Plain text with no colour codes, so it reads the same in a terminal
 * and in a build log.
 */
export function runSummary(
  report: LicenseReport,
  run: {
    formats: Format[];
    /** Whether the license files were copied */
    licenseFiles: boolean;
    plan: ReturnType<typeof planLicenseFiles>;
    /** Whether a --failOn or --onlyAllow rule was given */
    policyChecked: boolean;
    violations: PolicyViolation[];
    /** How many workspace members (the project's own code, never listed) there are */
    members?: number;
    /** The config file the options were read from */
    config?: string;
    /** The config file the --failOn / --onlyAllow rules came from */
    rulesFrom?: string;
  },
): string[] {
  const { total, direct, transitive, licenses } = summarize(report);
  const pm = report.license.packageManager;
  const listed = licenses.slice(0, SUMMARY_LICENSES).map(([name, n]) => `${name} ${n}`);
  if (licenses.length > SUMMARY_LICENSES) listed.push(`${licenses.length - SUMMARY_LICENSES} more`);
  const without = run.plan.missing.length
    ? `; ${count(run.plan.missing.length, 'package has', 'packages have')} none`
    : '';
  const policy = !run.policyChecked
    ? 'not checked (no --failOn or --onlyAllow rule)'
    : run.violations.length
      ? `failed, ${count(run.violations.length, 'package', 'packages')}`
      : 'passed';
  const rulesFrom = run.rulesFrom ? ` (rules from ${run.rulesFrom})` : '';
  // a `*` marks a license the scanner guessed from text; a policy can only trust it as far as the guess goes
  const failed = new Set(run.violations.map((v) => v.package));
  const guessed = run.policyChecked
    ? Object.entries(report.license.packages).filter(
        ([key, p]) => /\*($|[\s)])/.test(p.licenses) && !failed.has(key),
      )
    : [];
  const shownGuesses = guessed
    .slice(0, SUMMARY_GUESSES)
    .map(([key, p]) => `${key} (${p.licenses})`);
  if (guessed.length > SUMMARY_GUESSES)
    shownGuesses.push(`${guessed.length - SUMMARY_GUESSES} more`);
  return [
    ...(run.config ? [`Config: ${run.config}`] : []),
    `Wrote: ${['json', ...run.formats.map((f) => f.label)].join(', ')}`,
    `License files: ${run.licenseFiles ? `${Object.keys(run.plan.files).length} copied` : 'not copied'}${without}`,
    `Packages: ${total} (${direct} direct, ${transitive} transitive)${pm && pm.name !== 'unknown' ? `, installed with ${describePackageManager(pm)}` : ''}`,
    ...(run.members ? [`Workspace members: ${run.members}, not listed (your own code)`] : []),
    ...(listed.length ? [`Licenses: ${listed.join(', ')}`] : []),
    `Policy: ${policy}${run.policyChecked ? rulesFrom : ''}`,
    ...(guessed.length
      ? [
          `Check by hand: ${count(guessed.length, 'package', 'packages')} passed on a guessed license (marked *): ${shownGuesses.join(', ')}`,
        ]
      : []),
  ];
}

/** Only a plain `name: "range"` object is a dependency list; anything else in package.json is ignored. */
const declaredEntries = (value: unknown): [string, string][] =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.entries(value).filter((e): e is [string, string] => typeof e[1] === 'string')
    : [];

export function getDependencies(
  dependencies?: unknown,
  devDependencies?: unknown,
  optionalDependencies?: unknown,
  peerDependencies?: unknown,
): DeclaredDependency[] {
  const toDeclared =
    (type: DeclaredDependency['type']) =>
    ([name, version]: [string, string]): DeclaredDependency => ({
      name,
      version,
      label: `${name}@${version.replace(/^[\^~]/, '')}`,
      type,
    });
  return [
    ...declaredEntries(dependencies).map(toDeclared('dependency')),
    ...declaredEntries(devDependencies).map(toDeclared('devDependency')),
    ...declaredEntries(optionalDependencies).map(toDeclared('optionalDependency')),
    ...declaredEntries(peerDependencies).map(toDeclared('peerDependency')),
  ];
}

/** What the package.json in `dir` declares; nothing when it is missing or unreadable. */
const declaredIn = (dir: string): DeclaredDependency[] => {
  const m = (readJsonOrUndefined(join(dir, 'package.json')) ?? {}) as Record<string, unknown>;
  return getDependencies(
    m.dependencies,
    m.devDependencies,
    m.optionalDependencies,
    m.peerDependencies,
  );
};

export async function readModulePackageJson(path: string): Promise<ProjectInfo> {
  const packageData = readJsonOrUndefined(join(path, 'package.json')) as
    | Record<string, unknown>
    | null
    | undefined;
  if (typeof packageData !== 'object' || packageData === null || Array.isArray(packageData)) {
    throw new Error(
      `Not able to read the package file: ${path}/package.json (it must hold a JSON object)`,
    );
  }
  return {
    name:
      typeof packageData.name === 'string' && packageData.name
        ? packageData.name
        : basename(resolve(path)),
    rootKey:
      packageData.name && packageData.version
        ? `${packageData.name}@${packageData.version}`
        : undefined,
    declared: getDependencies(
      packageData.dependencies,
      packageData.devDependencies,
      packageData.optionalDependencies,
      packageData.peerDependencies,
    ),
  };
}

export async function findLicensesInfo(given: RunOptions): Promise<RunResult> {
  const config = given.config ? loadConfig(given.path, given.config) : undefined;
  // an option given here wins over the config file's; one left undefined falls back to it
  const parameter: RunOptions = {
    ...config?.options,
    ...Object.fromEntries(Object.entries(given).filter(([, value]) => value !== undefined)),
    path: given.path,
  };
  const rulesFrom =
    config &&
    ((given.failOn === undefined && config.options.failOn?.length) ||
      (given.onlyAllow === undefined && config.options.onlyAllow?.length))
      ? config.label
      : undefined;
  const { path } = parameter;
  const formats = selectFormats(parameter); // before any work, so a typo fails fast
  const rules = {
    failOn: expandPresets(toList(parameter.failOn), 'failOn'),
    onlyAllow: expandPresets(toList(parameter.onlyAllow), 'onlyAllow'),
  };
  if (parameter.ci && parameter.licenseFiles === true) {
    // ci writes into the same folder every time, where copied files of earlier runs would pile up unnoticed
    throw new Error('The ci option does not copy license files: remove licenseFiles: true, or ci');
  }
  const licenseFiles = parameter.licenseFiles ?? !parameter.ci;
  const clarified = parameter.clarificationsFile
    ? validateClarificationsFile(resolve(parameter.clarificationsFile))
    : [];
  const { name, declared, rootKey } = await readModulePackageJson(path);
  const scanOptions = { ...parameter, excludePackages: toList(parameter.excludePackages) };
  const scanDirectory: ScanDirectory = (dir) =>
    findLicenses(dir, { ...parameter, production: false });
  let result: LicenseMap;
  let gaps: ScanGap[];
  let installed: Iterable<string>;
  // run from inside a workspace member, the install (lockfile, node_modules, .pnp.cjs) is the workspace root's
  const workspaceRoot = findWorkspaceRoot(path);
  const packageManager = detectPackageManager(workspaceRoot ?? path);
  if (workspaceRoot && packageManager.layout === 'pnp') {
    throw new Error(
      `${path} is a workspace member of a Yarn Plug'n'Play project: run the tool in the workspace root, ${workspaceRoot}`,
    );
  }
  const memberDirs = findWorkspaceMembers(path);
  const members: Manifest[] = memberDirs.map((dir) => ({
    dir,
    label: `${relative(realPath(path), dir).split(sep).join('/')}/package.json`,
    declared: declaredIn(dir),
  }));
  if (packageManager.layout === 'pnp') {
    // Yarn Plug'n'Play has no node_modules: the packages are listed in .pnp.cjs and live in zip archives
    ({ result, gaps, installed } = await scanPnp(path, declared, scanOptions, scanDirectory));
  } else {
    // The scanner reads node_modules; a layout it only partly reads (pnpm's symlinked store) is completed.
    // Its own production mode starts from the root package.json alone, which in a monorepo declares only
    // tooling, so the whole tree is read and production is worked out here, from the root and every member.
    const options = { ...scanOptions, members };
    const scanned = await findLicenses(path, { ...parameter, production: false });
    const complete = await completeScan(path, declared, scanned, options, scanDirectory);
    // the project and its workspace members are its own code, not dependencies
    const own = new Set([path, ...members.map((m) => m.dir)].map(realPath));
    const needed =
      parameter.production &&
      productionPackages([{ dir: path, label: 'package.json', declared }, ...members]);
    result = Object.fromEntries(
      Object.entries(complete).filter(
        ([key, info]) =>
          !(info.path && own.has(realPath(info.path))) && (!needed || needed.has(key)),
      ),
    );
    const copies = installedCopies([path, ...memberDirs]);
    result = withPreferredCopies(result, copies);
    gaps = findScanGaps(path, declared, result, options);
    installed = [...Object.keys(complete), ...copies.keys()];
  }
  warnUnusedClarifications(clarified, installed, scanOptions.excludePackages);
  if (gaps.length) {
    // fail before anything is written, unless the user explicitly accepts an incomplete report
    const install = installCommand(packageManager);
    if (!parameter.allowIncomplete) throw new IncompleteScanError(gaps, { install });
    console.warn(`Warning: ${new IncompleteScanError(gaps, { install, written: true }).message}`);
  }
  const report = getExtendedJson(path, result, declared, rootKey, packageManager, members);
  // evaluated up front (the JUnit/HTML reports show it) but thrown last, so reports are always written
  const violations = checkLicensePolicy(report.license.packages, rules);
  const written = await writeReports(
    report,
    formats,
    { projectName: name, generatedAt: new Date(), violations, licenseFiles },
    parameter.outputDir,
    parameter.ci,
  );
  const plan = planLicenseFiles(report.license.packages);
  const outcomes = await Promise.allSettled([
    ...written.extras,
    ...(licenseFiles ? [copyLicenseFiles(written.destinationFolder, plan.files)] : []),
  ]);
  const failed = outcomes.find((o): o is PromiseRejectedResult => o.status === 'rejected');
  if (failed) throw failed.reason;
  const policyChecked = rules.failOn.length > 0 || rules.onlyAllow.length > 0;
  console.log(
    runSummary(report, {
      formats,
      licenseFiles,
      plan,
      policyChecked,
      violations,
      members: memberDirs.length,
      config: config?.label,
      rulesFrom,
    }).join('\n'),
  );
  if (violations.length) throw new LicensePolicyError(violations, written.destinationFolder);
  return { outputFolder: written.destinationFolder };
}

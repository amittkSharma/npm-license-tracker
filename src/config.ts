import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { readPackageJson, realPath } from './fs-utils';
import type { RunOptions } from './types';
import { findWorkspaceRoot } from './workspaces';

export const CONFIG_FILE = 'license-tracker.json';
const PACKAGE_KEY = 'licenseTracker';

/** What each config option must be; the names are the CLI's. */
const KINDS = {
  format: 'format',
  outputDir: 'path',
  clarificationsFile: 'path',
  ci: 'boolean',
  licenseFiles: 'boolean',
  production: 'boolean',
  excludePrivatePackages: 'boolean',
  allowIncomplete: 'boolean',
  failOn: 'list',
  onlyAllow: 'list',
  excludePackages: 'list',
} as const;

export type ConfigOptions = Pick<RunOptions, Exclude<keyof typeof KINDS, 'format'> | 'formats'>;

export interface LoadedConfig {
  /** Where the options came from, relative to the scanned folder, for the run summary */
  label: string;
  options: ConfigOptions;
}

/** Edit distance, for "Did you mean" on a mistyped option name. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    row = next;
  }
  return row[b.length];
}

/** Checks a config object and turns it into run() options; relative paths resolve against `baseDir`. */
function parse(data: unknown, label: string, baseDir: string): ConfigOptions {
  const fail = (message: string): never => {
    throw new Error(`${label}: ${message}`);
  };
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return fail('must be a JSON object, such as { "onlyAllow": ["@permissive"] }');
  }
  const options: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(data)) {
    if (!Object.hasOwn(KINDS, key)) {
      const close = Object.keys(KINDS).find(
        (known) => known.toLowerCase() === key.toLowerCase() || distance(known, key) <= 2,
      );
      fail(
        `unknown option "${key}".${close ? ` Did you mean "${close}"?` : ''} Known options: ${Object.keys(KINDS).join(', ')}`,
      );
    }
    const kind = KINDS[key as keyof typeof KINDS];
    const isList = Array.isArray(value) && value.every((item) => typeof item === 'string');
    if (kind === 'boolean' && typeof value !== 'boolean') fail(`"${key}" must be true or false`);
    if (kind === 'list' && !isList) fail(`"${key}" must be a list of strings, such as ["MIT"]`);
    // an empty rule list turns the license check off without a word; in a shared file that must be deliberate
    if (
      (key === 'failOn' || key === 'onlyAllow') &&
      !(value as string[]).some((item) => item.trim())
    ) {
      fail(`"${key}" is empty, so it would check nothing: list at least one license, or remove it`);
    }
    if (kind === 'path' && typeof value !== 'string') fail(`"${key}" must be a string`);
    if (kind === 'format' && value !== 'all' && !isList) {
      fail(`"${key}" must be "all" or a list, such as ["html", "csv"]`);
    }
    if (kind === 'format') options.formats = value;
    else options[key] = kind === 'path' ? resolve(baseDir, value as string) : value;
  }
  return options as ConfigOptions;
}

const readJson = (file: string): unknown => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Cannot read config file ${file}: ${err}`);
  }
};

/**
 * The options from a config file: `config` names one, or with `true` it is looked for in `path`, then in
 * the workspace root `path` belongs to (never further up). Either `license-tracker.json` or a
 * `"licenseTracker"` key in package.json; the first folder that has one wins.
 */
export function loadConfig(path: string, config: true | string): LoadedConfig | undefined {
  const name = (file: string) =>
    relative(realPath(path), realPath(file)).split(sep).join('/') || file;
  if (config !== true) {
    const file = resolve(config);
    return { label: name(file), options: parse(readJson(file), name(file), dirname(file)) };
  }
  const root = findWorkspaceRoot(path);
  for (const dir of root ? [path, root] : [path]) {
    const file = join(dir, CONFIG_FILE);
    const inPackage = (readPackageJson(dir) as Record<string, unknown> | undefined)?.[PACKAGE_KEY];
    if (existsSync(file) && inPackage !== undefined) {
      throw new Error(
        `${dir} has both ${CONFIG_FILE} and a "${PACKAGE_KEY}" key in package.json: keep one`,
      );
    }
    if (existsSync(file)) {
      return { label: name(file), options: parse(readJson(file), name(file), dir) };
    }
    if (inPackage !== undefined) {
      const label = `${name(join(dir, 'package.json'))} (${PACKAGE_KEY})`;
      return { label, options: parse(inPackage, label, dir) };
    }
  }
  return undefined;
}

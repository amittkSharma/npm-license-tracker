import { type PackageJson, readPackageJson, realPath, resolveInstalled } from './fs-utils';
import type { DeclaredDependency, LicenseMap, RunOptions } from './types';

export interface ScanGap {
  /** `not-installed`: nowhere on disk. `not-scanned`: on disk, but missing from the scan result. */
  kind: 'not-installed' | 'not-scanned';
  /** `name` or `name@version` */
  what: string;
  /** `package.json` or `name@version` of the package that needs it */
  requiredBy: string;
  /** For `not-scanned`: the real folder the package is installed in (symlinks resolved) */
  dir?: string;
}

export class IncompleteScanError extends Error {
  readonly gaps: ScanGap[];

  /**
   * @param install the command that installs the project's dependencies (see `installCommand`)
   * @param written the report is written anyway (`allowIncomplete`): the message is then a warning
   */
  constructor(gaps: ScanGap[], { install = 'npm ci', written = false } = {}) {
    const section = (kind: ScanGap['kind'], title: string) => {
      const items = gaps.filter((g) => g.kind === kind);
      if (!items.length) return [];
      const shown = items.slice(0, 10).map((g) => `    - ${g.what} (required by ${g.requiredBy})`);
      const more =
        items.length > shown.length ? [`    ... and ${items.length - shown.length} more`] : [];
      return [`  ${title}:`, ...shown, ...more];
    };
    super(
      [
        written
          ? 'The scan is incomplete: the report is written anyway (--allowIncomplete), but it leaves out the dependencies below and whatever they need.'
          : 'The scan is incomplete, so a report would hide dependencies. Nothing was written.',
        ...section('not-installed', 'Not installed'),
        ...section('not-scanned', 'Installed, but the scanner did not read them'),
        `Install the dependencies first (\`${install}\`). If they are installed, they use a layout the scanner cannot read.`,
        ...(written ? [] : ['To write the report anyway, use --allowIncomplete.']),
      ].join('\n'),
    );
    this.name = 'IncompleteScanError';
    this.gaps = gaps;
  }
}

type Options = Pick<RunOptions, 'production' | 'excludePrivatePackages' | 'excludePackages'> & {
  /** The project's workspace members: their dependencies are checked like the project's own */
  members?: Manifest[];
};

/** A folder of the project's own code (the project or a workspace member) and what it declares. */
export interface Manifest {
  dir: string;
  /** how a gap names it: `package.json`, `packages/app/package.json` */
  label: string;
  declared: DeclaredDependency[];
}

/** Whether the user's exclusion options leave this package out (the scanner's own prefix rule). */
export const isExcludedPackage = (pkg: PackageJson, options: Options): boolean =>
  (!!options.excludePrivatePackages && !!pkg.private) ||
  toArray(options.excludePackages).some((pattern) =>
    matchesExclusion(`${pkg.name}@${pkg.version}`, pattern),
  );

const toArray = (value: string[] | undefined): string[] => value ?? [];

/** The scanner's own rule: `name`, `name@major` or `name@version`, matched as a prefix of `name@version`. */
const matchesExclusion = (key: string, pattern: string): boolean =>
  key.startsWith(pattern.lastIndexOf('@') > 0 ? pattern : `${pattern}@`);

/**
 * Checks that the scan really covers the dependency tree. Every required dependency of the project and
 * of each scanned package must be installed *and* be in the scan result. Without this, an uninstalled
 * project or an unreadable layout (pnpm) produces a confident but empty or partial report.
 * Packages the user excluded on purpose (private, `excludePackages`) are not gaps.
 */
export function findScanGaps(
  root: string,
  declared: DeclaredDependency[],
  scanned: LicenseMap,
  options: Options & { excludePackages?: string[] } = {},
): ScanGap[] {
  // the scanner keys its result by `name@version`: copies of one version installed in several places
  // (nested node_modules) are a single entry, so identity, not location, says whether a package was read
  const scannedKeys = new Set(Object.keys(scanned));
  const isExcluded = (pkg: PackageJson): boolean => isExcludedPackage(pkg, options);
  const projects: Manifest[] = [
    { dir: root, label: 'package.json', declared },
    ...(options.members ?? []),
  ];
  // a member is the project's own code, not a dependency; its own dependencies are checked below
  const own = new Set(projects.map((p) => realPath(p.dir)));

  const gaps = new Map<string, ScanGap>();
  /** Packages to look beneath: everything scanned, plus excluded ones (their dependencies still count) */
  const queue: { dir: string; label: string }[] = [];
  const visited = new Set<string>();
  const enqueue = (dir: string, label: string) => {
    const real = realPath(dir);
    if (visited.has(real)) return;
    visited.add(real);
    queue.push({ dir: real, label });
  };

  const check = (found: ReturnType<typeof resolveInstalled>, name: string, requiredBy: string) => {
    if (!found) {
      // the first reason found is kept (the project's own package.json is checked first)
      const key = `not-installed:${name}`;
      if (!gaps.has(key)) gaps.set(key, { kind: 'not-installed', what: name, requiredBy });
      return;
    }
    const what = `${found.pkg.name}@${found.pkg.version}`;
    if (scannedKeys.has(what) || own.has(realPath(found.dir))) return;
    if (isExcluded(found.pkg)) {
      // left out on purpose, but whatever it needs is still installed and still belongs in the report
      enqueue(found.dir, what);
      return;
    }
    const key = `not-scanned:${what}`;
    if (!gaps.has(key)) {
      gaps.set(key, { kind: 'not-scanned', what, requiredBy, dir: realPath(found.dir) });
    }
  };

  // what the project and its members declare (devDependencies too, unless they were left out on purpose)
  for (const project of projects) {
    for (const d of project.declared) {
      if (options.production && d.type === 'devDependency') continue;
      const found = resolveInstalled(project.dir, d.name);
      // an optional or peer dependency may be absent (another platform's binary, a peer nobody installed)
      if (!found && (d.type === 'optionalDependency' || d.type === 'peerDependency')) continue;
      check(found, d.name, project.label);
    }
  }
  for (const info of Object.values(scanned)) {
    if (info.path) enqueue(info.path, `${info.name}@${info.version}`);
  }
  // what every one of those packages needs to run (optional dependencies may legitimately be absent)
  for (let i = 0; i < queue.length; i++) {
    const { dir, label } = queue[i];
    const pkg = readPackageJson(dir);
    // Packages such as esbuild list their platform binaries ONLY under `optionalDependencies`, so both
    // lists are read. An optional dependency may be absent (the binary for another platform), but when it
    // IS installed (the one for this platform) it belongs in the report like any other package.
    // A peer dependency is installed by whoever uses the package; when it IS installed it loads at run time
    // and is reported (as productionPackages does), when nobody installed it that is not a gap.
    const optional = pkg?.optionalDependencies ?? {};
    const peers = pkg?.peerDependencies ?? {};
    for (const name of new Set([
      ...Object.keys(pkg?.dependencies ?? {}),
      ...Object.keys(optional),
      ...Object.keys(peers),
    ])) {
      const found = resolveInstalled(dir, name);
      if (!found && (name in optional || name in peers)) continue;
      check(found, name, label);
    }
  }
  return [...gaps.values()];
}

/**
 * `name@version` of every package production code can load: what the project and its workspace members
 * declare outside devDependencies, then whatever those need (dependencies, optional dependencies, and
 * peer dependencies that are installed), each resolved from where it is installed, as Node resolves it.
 */
export function productionPackages(projects: Manifest[]): Set<string> {
  const keys = new Set<string>();
  const visited = new Set<string>();
  const queue: string[] = [];
  const visit = (from: string, name: string) => {
    const found = resolveInstalled(from, name);
    if (!found) return; // a missing one is a gap, reported by findScanGaps
    keys.add(`${found.pkg.name}@${found.pkg.version}`);
    const real = realPath(found.dir);
    if (!visited.has(real)) {
      visited.add(real);
      queue.push(real);
    }
  };
  for (const project of projects) {
    for (const d of project.declared) if (d.type !== 'devDependency') visit(project.dir, d.name);
  }
  while (queue.length) {
    const dir = queue.pop() as string;
    const pkg = readPackageJson(dir);
    const needs = [pkg?.dependencies, pkg?.optionalDependencies, pkg?.peerDependencies];
    for (const name of new Set(needs.flatMap((list) => Object.keys(list ?? {})))) visit(dir, name);
  }
  return keys;
}

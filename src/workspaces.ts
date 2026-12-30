import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { readJsonOrUndefined, realPath } from './fs-utils';

/** The `workspaces` of package.json (npm, Yarn) or the `packages` of pnpm-workspace.yaml. */
function workspacePatterns(root: string): string[] {
  const manifest = readJsonOrUndefined(join(root, 'package.json')) as
    | { workspaces?: unknown }
    | undefined;
  const field = manifest?.workspaces;
  const list = Array.isArray(field)
    ? field
    : ((field as { packages?: unknown } | undefined)?.packages ?? []);
  const patterns = Array.isArray(list) ? list.filter((p) => typeof p === 'string') : [];
  return [...patterns, ...pnpmPatterns(root)];
}

/**
 * The block list under `packages:` in pnpm-workspace.yaml.
 * ponytail: line-based, not a YAML parser; the flow form `packages: [a, b]` is not read.
 */
function pnpmPatterns(root: string): string[] {
  let text: string;
  try {
    text = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  } catch {
    return [];
  }
  const patterns: string[] = [];
  let inPackages = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*#/.test(line)) continue; // a comment, wherever it starts, doesn't end the list
    if (/^\S/.test(line)) inPackages = /^packages\s*:\s*(#.*)?$/.test(line);
    const item = inPackages && /^\s+-\s*(['"]?)([^'"#]+?)\1\s*(#.*)?$/.exec(line);
    if (item) patterns.push(item[2]);
  }
  return patterns;
}

const subfolders = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && !e.name.startsWith('.') && e.name !== 'node_modules')
      .map((e) => join(dir, e.name));
  } catch {
    return [];
  }
};

const segmentRegex = (segment: string): RegExp =>
  new RegExp(
    `^${segment
      .replace(/[.+^${}()|[\]\\]/g, '\\$&')
      .replace(/\*/g, '.*')
      .replace(/\?/g, '.')}$`,
  );

/**
 * Folders matching a workspace glob. Supports `*`, `?` and `**` (any depth); not braces or classes.
 * ponytail: own matcher because fs.globSync needs Node 22; switch to it once Node 20 support ends.
 */
function expand(root: string, pattern: string): string[] {
  let dirs = [root];
  for (const segment of pattern.replace(/^\.\//, '').split('/').filter(Boolean)) {
    if (segment === '**') {
      const all: string[] = [];
      const walk = (dir: string) => {
        all.push(dir);
        for (const sub of subfolders(dir)) walk(sub);
      };
      for (const dir of dirs) walk(dir);
      dirs = all;
    } else if (/[*?]/.test(segment)) {
      const regex = segmentRegex(segment);
      dirs = dirs.flatMap(subfolders).filter((d) => regex.test(basename(d)));
    } else {
      dirs = dirs.map((d) => join(d, segment)).filter((d) => existsSync(d));
    }
  }
  return dirs;
}

/**
 * Real folders of the project's workspace members: every folder with a package.json that the
 * workspace patterns match and no `!pattern` excludes. The root itself is never a member.
 */
export function findWorkspaceMembers(root: string): string[] {
  const patterns = workspacePatterns(root);
  const excluded = new Set(
    patterns
      .filter((p) => p.startsWith('!'))
      .flatMap((p) => expand(root, p.slice(1)))
      .map(realPath),
  );
  const rootReal = realPath(root);
  const members = patterns
    .filter((p) => !p.startsWith('!'))
    .flatMap((p) => expand(root, p))
    .filter((d) => existsSync(join(d, 'package.json')))
    .map(realPath)
    .filter((d) => d !== rootReal && !excluded.has(d));
  return [...new Set(members)].sort();
}

/** The workspace root that has `dir` as a member (the nearest one up the tree), or undefined. */
export function findWorkspaceRoot(dir: string): string | undefined {
  const own = realPath(dir);
  for (let parent = dirname(own); ; parent = dirname(parent)) {
    if (workspacePatterns(parent).length && findWorkspaceMembers(parent).includes(own))
      return parent;
    if (dirname(parent) === parent) return undefined;
  }
}

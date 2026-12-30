import assert from 'node:assert/strict';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { test } from 'node:test';
import { run } from '../src/index';
import { findWorkspaceMembers } from '../src/workspaces';
import { makeTree, runDir } from './helpers';

const pkg = (name: string, extra: object = {}) => ({
  name,
  version: '1.0.0',
  license: 'MIT',
  ...extra,
});

/**
 * An npm/Yarn classic monorepo: the root only has tooling (devDependencies); the product is in the
 * workspace members, which npm links into node_modules. `lib` is a member that `app` depends on.
 */
function makeMonorepo(): string {
  return makeTree(
    {
      'package.json': {
        name: 'mono',
        version: '1.0.0',
        private: true,
        workspaces: ['packages/*', '!packages/ignored'],
        devDependencies: { tool: '1.0.0' },
      },
      'packages/app/package.json': pkg('app', {
        license: 'UNLICENSED',
        dependencies: { a: '1.0.0', lib: '1.0.0' },
        devDependencies: { 'app-tool': '1.0.0' },
      }),
      'packages/lib/package.json': pkg('lib', { dependencies: { b: '1.0.0' } }),
      // a member whose name npm rejects (an unfilled template) still ships its dependencies
      'packages/template/package.json': { name: '$APP_NAME$', dependencies: { d: '1.0.0' } },
      'packages/ignored/package.json': pkg('ignored', { dependencies: { e: '1.0.0' } }),
      'node_modules/a/package.json': pkg('a', { dependencies: { c: '1.0.0' } }),
      'node_modules/b/package.json': pkg('b'),
      'node_modules/c/package.json': pkg('c'),
      'node_modules/d/package.json': pkg('d'),
      'node_modules/e/package.json': pkg('e'),
      'node_modules/tool/package.json': pkg('tool'),
      'node_modules/app-tool/package.json': pkg('app-tool'),
    },
    { 'node_modules/app': 'packages/app', 'node_modules/lib': 'packages/lib' },
  );
}

const reported = async (options: object) => {
  const root = makeMonorepo();
  await run({ path: root, ...options });
  const report = JSON.parse(readFileSync(join(runDir(root), 'npm_licenses.json'), 'utf8'));
  return Object.keys(report.license.packages).sort();
};

test('monorepo --production: follows every workspace member, not just the root', async () => {
  assert.deepEqual(await reported({ production: true }), [
    'a:1.0.0',
    'b:1.0.0',
    'c:1.0.0',
    'd:1.0.0',
  ]);
});

test('monorepo: workspace members are the project itself and are not listed', async () => {
  const log = console.log;
  const lines: string[] = [];
  console.log = (line: string) => lines.push(line);
  let keys: string[];
  try {
    keys = await reported({});
  } finally {
    console.log = log;
  }
  // packages/app, packages/lib and the template; packages/ignored is excluded by "!packages/ignored"
  assert.match(lines.join('\n'), /^Workspace members: 3, not listed \(your own code\)$/m);
  assert.deepEqual(keys, [
    'a:1.0.0',
    'app-tool:1.0.0',
    'b:1.0.0',
    'c:1.0.0',
    'd:1.0.0',
    'e:1.0.0',
    'tool:1.0.0',
  ]);
});

test('monorepo --production: a dependency a member needs but is not installed fails the run', async () => {
  const root = makeMonorepo();
  const app = join(root, 'packages/app/package.json');
  const manifest = JSON.parse(readFileSync(app, 'utf8'));
  manifest.dependencies.missing = '1.0.0';
  writeFileSync(app, JSON.stringify(manifest));
  await assert.rejects(
    run({ path: root, production: true }),
    /missing \(required by packages\/app\/package.json\)/,
  );
});

test('findWorkspaceMembers: package.json (both forms) and pnpm-workspace.yaml, with ** and !', () => {
  const files = {
    'apps/web/package.json': pkg('web'),
    'apps/web/node_modules/x/package.json': pkg('x'), // never a member
    'libs/deep/nested/package.json': pkg('nested'),
    'libs/no-manifest/readme.json': {},
    'tools/skip/package.json': pkg('skip'),
  };
  const members = (root: string) =>
    findWorkspaceMembers(root).map((d) => d.slice(realpathSync(root).length + 1));
  const yarn = makeTree({
    ...files,
    'package.json': {
      name: 'r',
      workspaces: { packages: ['apps/*', 'libs/**', 'tools/*', '!tools/skip'] },
    },
  });
  assert.deepEqual(members(yarn), ['apps/web', 'libs/deep/nested']);
  const pnpm = makeTree({ ...files, 'package.json': { name: 'r' } });
  writeFileSync(
    join(pnpm, 'pnpm-workspace.yaml'),
    "packages:\n  - 'apps/*'   # the apps\n  - \"libs/**\"\n  - '!libs/deep/**'\ncatalog:\n  - 'tools/*'\n",
  );
  assert.deepEqual(members(pnpm), ['apps/web']);
  assert.deepEqual(findWorkspaceMembers(makeTree({ 'package.json': { name: 'single' } })), []);
});

test("pnpm monorepo --production: a member's dependencies, linked in its own node_modules, are found", async () => {
  const store = (n: string) => `node_modules/.pnpm/${n}@1.0.0/node_modules/${n}`;
  const root = makeTree(
    {
      'package.json': { name: 'mono', version: '1.0.0', devDependencies: { tool: '1.0.0' } },
      'packages/app/package.json': pkg('app', {
        dependencies: { a: '1.0.0' },
        devDependencies: { 'app-tool': '1.0.0' },
      }),
      [`${store('a')}/package.json`]: pkg('a', { dependencies: { b: '1.0.0' } }),
      [`${store('b')}/package.json`]: pkg('b'),
      [`${store('tool')}/package.json`]: pkg('tool'),
      [`${store('app-tool')}/package.json`]: pkg('app-tool'),
    },
    {
      'node_modules/tool': store('tool'),
      'packages/app/node_modules/a': store('a'),
      'packages/app/node_modules/app-tool': store('app-tool'),
      'node_modules/.pnpm/a@1.0.0/node_modules/b': store('b'),
    },
  );
  writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - packages/*\n');
  const keys = async (options: object) => {
    const out = await run({ path: root, ...options });
    const report = JSON.parse(readFileSync(join(out.outputFolder, 'npm_licenses.json'), 'utf8'));
    return Object.keys(report.license.packages).sort();
  };
  assert.deepEqual(await keys({ production: true }), ['a:1.0.0', 'b:1.0.0']);
  assert.deepEqual(await keys({}), ['a:1.0.0', 'app-tool:1.0.0', 'b:1.0.0', 'tool:1.0.0']);
});

const reportAt = async (path: string, options: object = {}) => {
  const { outputFolder } = await run({ path, ...options });
  return JSON.parse(readFileSync(join(outputFolder, 'npm_licenses.json'), 'utf8')).license;
};
const directOf = (packages: Record<string, { dependencyType: string }>) =>
  Object.keys(packages)
    .filter((k) => packages[k].dependencyType === 'direct')
    .sort();

test('monorepo: what the root or any workspace member declares is direct', async () => {
  const report = await reportAt(makeMonorepo(), { outputDir: makeTree({}) });
  // b is declared by the member lib, d by the template member; c only by the package a; e by no member
  assert.deepEqual(directOf(report.packages), [
    'a:1.0.0',
    'app-tool:1.0.0',
    'b:1.0.0',
    'd:1.0.0',
    'tool:1.0.0',
  ]);
});

test("run from inside a member: hoisted dependencies are direct, the package manager is the workspace root's", async () => {
  const root = makeMonorepo();
  writeFileSync(join(root, 'package-lock.json'), JSON.stringify({ lockfileVersion: 3 }));
  const report = await reportAt(join(root, 'packages/app'), { outputDir: makeTree({}) });
  assert.deepEqual(Object.keys(report.packages).sort(), [
    'a:1.0.0',
    'app-tool:1.0.0',
    'b:1.0.0',
    'c:1.0.0',
    'lib:1.0.0',
  ]);
  assert.deepEqual(directOf(report.packages), ['a:1.0.0', 'app-tool:1.0.0', 'lib:1.0.0']);
  assert.equal(report.packageManager?.name, 'npm');
});

test('run from inside a member: a peer dependency installed at the workspace root is reported', async () => {
  const root = makeTree(
    {
      'package.json': { name: 'mono', version: '1.0.0', workspaces: ['packages/*'] },
      'packages/app/package.json': pkg('app', { dependencies: { ui: '1.0.0' } }),
      // ui needs react at run time, but leaves installing it to whoever uses ui
      'node_modules/ui/package.json': pkg('ui', { peerDependencies: { react: '*', absent: '*' } }),
      'node_modules/react/package.json': pkg('react', { dependencies: { scheduler: '1.0.0' } }),
      'node_modules/scheduler/package.json': pkg('scheduler'),
    },
    { 'node_modules/app': 'packages/app' },
  );
  for (const production of [false, true]) {
    const report = await reportAt(join(root, 'packages/app'), {
      production,
      outputDir: makeTree({}),
    });
    // a peer nobody installed (absent) is not an error
    assert.deepEqual(Object.keys(report.packages).sort(), [
      'react:1.0.0',
      'scheduler:1.0.0',
      'ui:1.0.0',
    ]);
  }
});

test('pnpm: a peer dependency linked next to the package in the store is reported', async () => {
  const store = (n: string) => `node_modules/.pnpm/${n}@1.0.0/node_modules/${n}`;
  const root = makeTree(
    {
      'package.json': { name: 'app', version: '1.0.0', dependencies: { ui: '1.0.0' } },
      [`${store('ui')}/package.json`]: pkg('ui', { peerDependencies: { react: '*' } }),
      [`${store('react')}/package.json`]: pkg('react'),
    },
    {
      'node_modules/ui': store('ui'),
      'node_modules/.pnpm/ui@1.0.0/node_modules/react': store('react'),
    },
  );
  writeFileSync(join(root, 'pnpm-lock.yaml'), "lockfileVersion: '9.0'\n");
  for (const production of [false, true]) {
    const report = await reportAt(root, { production, outputDir: makeTree({}) });
    assert.deepEqual(Object.keys(report.packages).sort(), ['react:1.0.0', 'ui:1.0.0']);
  }
});

test('pnpm-workspace.yaml: a comment at the start of a line inside the packages list does not end it', () => {
  const root = makeTree({
    'package.json': { name: 'mono' },
    'packages/lib/package.json': {},
    'apps/web/package.json': {},
  });
  writeFileSync(
    join(root, 'pnpm-workspace.yaml'),
    "packages:\n  - 'packages/*'\n# the apps\n  - 'apps/*'\nonlyBuiltDependencies:\n  - esbuild\n",
  );
  const members = findWorkspaceMembers(root).map((dir) => relative(realpathSync(root), dir));
  assert.deepEqual(members.sort(), [join('apps', 'web'), join('packages', 'lib')]);
});

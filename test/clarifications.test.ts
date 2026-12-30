import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { run } from '../src/index';
import { makeFixture, makePnpProject, makeTree, writeJson } from './helpers';

/** Runs the scan and returns every warning it printed. */
const warningsOf = async (options: Parameters<typeof run>[0]): Promise<string[]> => {
  const warn = console.warn;
  const lines: string[] = [];
  console.warn = (line: string) => lines.push(line);
  try {
    await run({ outputDir: makeTree({}), licenseFiles: false, ...options });
  } finally {
    console.warn = warn;
  }
  return lines.filter((l) => l.includes('clarification'));
};

test('a clarification that matches no installed package is reported, one that does is not', async () => {
  const root = makeFixture();
  const file = writeJson(join(root, 'clarifications.json'), {
    'foo@1.0.0': { licenses: 'MIT' }, // installed
    'foo@^2.0.0': { licenses: 'MIT' }, // a range: foo is installed (2.0.0, nested)
    'ghost@1.0.0': { licenses: 'MIT' }, // not installed at all: stale or mistyped
    'foo@9.9.9': { licenses: 'MIT' }, // foo is installed, but not this version
    'baz@3.0.0': { licenses: 'MIT' }, // a devDependency: installed, so used even in a production run
  });
  for (const production of [false, true]) {
    assert.deepEqual(await warningsOf({ path: root, clarificationsFile: file, production }), [
      'Warning: clarification "ghost@1.0.0" matched no installed package; remove it, or check the name and version',
      'Warning: clarification "foo@9.9.9" matched no installed package; remove it, or check the name and version',
    ]);
  }
});

test('a clarification for a package left out by --excludePackages says so', async () => {
  const root = makeFixture();
  const file = writeJson(join(root, 'c.json'), { '@sc/bar@2.0.0': { licenses: 'ISC' } });
  assert.deepEqual(
    await warningsOf({ path: root, clarificationsFile: file, excludePackages: ['@sc/bar'] }),
    [
      'Warning: clarification "@sc/bar@2.0.0" applies to a package left out by excludePackages, so it has no effect',
    ],
  );
});

test("Plug'n'Play: clarifications are checked against Yarn's package list, production runs included", async () => {
  const root = makePnpProject({
    prod: ['a'],
    dev: ['d'],
    packages: [{ name: 'a' }, { name: 'd' }],
  });
  const file = writeJson(join(root, 'c.json'), {
    'a@1.0.0': { licenses: 'MIT' },
    'd@1.0.0': { licenses: 'MIT' },
    'zzz@1.0.0': { licenses: 'MIT' },
  });
  assert.deepEqual(await warningsOf({ path: root, clarificationsFile: file, production: true }), [
    'Warning: clarification "zzz@1.0.0" matched no installed package; remove it, or check the name and version',
  ]);
});

test('excludePackages "baz" leaves out baz only: a stale bazooka clarification is still reported', async () => {
  const root = makeFixture();
  const file = writeJson(join(root, 'clarifications.json'), {
    'bazooka@1.0.0': { licenses: 'MIT' }, // not installed
    'baz@3.0.0': { licenses: 'MIT' }, // installed, but excluded
  });
  const warnings = await warningsOf({
    path: root,
    clarificationsFile: file,
    excludePackages: ['baz'],
  });
  assert.deepEqual(warnings, [
    'Warning: clarification "bazooka@1.0.0" matched no installed package; remove it, or check the name and version',
    'Warning: clarification "baz@3.0.0" applies to a package left out by excludePackages, so it has no effect',
  ]);
});

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { loadConfig } from '../src/config';
import { LicensePolicyError, run } from '../src/index';
import { makeFixture, makeTree, writeJson } from './helpers';

const patchRoot = (root: string, patch: object) => {
  const file = join(root, 'package.json');
  writeJson(file, { ...JSON.parse(readFileSync(file, 'utf8')), ...patch });
};

const exec = promisify(execFile);
const cli = (...args: string[]) =>
  exec(process.execPath, ['--import', 'tsx', 'bin/npm-tracker.ts', ...args]);

/** Runs `run()` and returns what it printed. */
const capture = async (fn: () => Promise<unknown>): Promise<{ out: string; error?: unknown }> => {
  const log = console.log;
  const lines: string[] = [];
  console.log = (line: string) => lines.push(line);
  try {
    await fn();
    return { out: lines.join('\n') };
  } catch (error) {
    return { out: lines.join('\n'), error };
  } finally {
    console.log = log;
  }
};

test('license-tracker.json is read: lists, formats, and paths relative to the file', async () => {
  const root = makeFixture();
  const out = makeTree({});
  writeJson(join(root, 'license-tracker.json'), {
    format: ['markdown'],
    outputDir: 'reports', // relative to the config file
    ci: true,
    onlyAllow: ['@permissive'],
    excludePackages: ['baz'],
  });
  const { out: printed, error } = await capture(() => run({ path: root, config: true }));
  assert.equal(error, undefined);
  const dir = join(root, 'reports');
  assert.ok(existsSync(join(dir, 'npm_licenses.md')));
  const report = JSON.parse(readFileSync(join(dir, 'npm_licenses.json'), 'utf8'));
  assert.ok(!report.license.packages['baz:3.0.0']); // excluded by the config
  assert.match(printed, /^Config: license-tracker\.json$/m);
  assert.match(printed, /^Policy: passed \(rules from license-tracker\.json\)$/m);
  assert.ok(!existsSync(join(out, 'npm_licenses'))); // nothing anywhere else
});

test('the "licenseTracker" key in package.json works too; options passed to run() win', async () => {
  const root = makeFixture();
  patchRoot(root, { licenseTracker: { failOn: ['MIT'], ci: true } });
  const outputDir = makeTree({});
  const { out, error } = await capture(() => run({ path: root, config: true, outputDir }));
  assert.ok(error instanceof LicensePolicyError);
  assert.match(out, /^Config: package\.json \(licenseTracker\)$/m);
  assert.ok(existsSync(join(outputDir, 'npm_licenses.json'))); // ci from the config, outputDir from run()
  // a rule given directly replaces the config's
  const passed = await capture(() =>
    run({ path: root, config: true, outputDir, failOn: ['GPL-3.0'] }),
  );
  assert.equal(passed.error, undefined);
  assert.match(passed.out, /^Policy: passed$/m);
});

test('without config: true, run() reads no config file', async () => {
  const root = makeFixture();
  writeJson(join(root, 'license-tracker.json'), { failOn: ['MIT'] });
  const { error, out } = await capture(() => run({ path: root, outputDir: makeTree({}) }));
  assert.equal(error, undefined);
  assert.doesNotMatch(out, /Config:/);
});

test('a workspace member uses the workspace root config when it has none', () => {
  const root = makeFixture({ workspaces: ['packages/*'] });
  mkdirSync(join(root, 'packages', 'app'), { recursive: true });
  writeJson(join(root, 'packages', 'app', 'package.json'), { name: 'app', version: '1.0.0' });
  writeJson(join(root, 'license-tracker.json'), { production: true, clarificationsFile: 'c.json' });
  const found = loadConfig(join(root, 'packages', 'app'), true);
  assert.equal(found?.label, '../../license-tracker.json');
  assert.deepEqual(found?.options, {
    production: true,
    clarificationsFile: join(realpathSync(root), 'c.json'),
  });
  // its own config wins
  writeJson(join(root, 'packages', 'app', 'license-tracker.json'), { ci: true });
  assert.deepEqual(loadConfig(join(root, 'packages', 'app'), true)?.options, { ci: true });
});

test('config files are checked strictly', () => {
  const root = makeFixture();
  const file = join(root, 'license-tracker.json');
  const bad = (data: unknown, message: RegExp) => {
    writeJson(file, data);
    assert.throws(() => loadConfig(root, true), message);
  };
  bad(
    { onlyallow: ['MIT'] },
    /license-tracker\.json: unknown option "onlyallow"\. Did you mean "onlyAllow"\?/,
  );
  bad({ fomrat: 'all' }, /unknown option "fomrat"\. Did you mean "format"\?/);
  bad({ path: '.' }, /unknown option "path"/);
  bad({ production: 'yes' }, /"production" must be true or false/);
  bad({ failOn: 'MIT;ISC' }, /"failOn" must be a list of strings, such as \["MIT"\]/);
  bad({ format: 'csv' }, /"format" must be "all" or a list, such as \["html", "csv"\]/);
  bad({ outputDir: 3 }, /"outputDir" must be a string/);
  // an empty rule list would quietly turn the license check off
  bad(
    { onlyAllow: [] },
    /"onlyAllow" is empty, so it would check nothing: list at least one license, or remove it/,
  );
  bad({ failOn: [' '] }, /"failOn" is empty/);
  bad([], /must be a JSON object/);
  // both places at once is ambiguous
  writeJson(file, {});
  patchRoot(root, { licenseTracker: {} });
  assert.throws(
    () => loadConfig(root, true),
    /both license-tracker\.json and a "licenseTracker" key in package\.json/,
  );
  // an explicit file must exist
  assert.throws(() => loadConfig(root, join(root, 'nope.json')), /Cannot read config file/);
});

test('CLI: finds the config, a flag overrides it, --no-config ignores it, --config picks one', async () => {
  const root = makeFixture();
  const outputDir = makeTree({});
  writeJson(join(root, 'license-tracker.json'), { onlyAllow: ['ISC'], ci: true, outputDir });
  await assert.rejects(cli('--path', root), (err: { code: number; stdout: string }) => {
    assert.equal(err.code, 1);
    assert.match(err.stdout, /^Config: license-tracker\.json$/m);
    return true;
  });
  const flag = await cli('--path', root, '--onlyAllow', '@permissive');
  assert.match(flag.stdout, /^Policy: passed$/m);
  const none = await cli('--path', root, '--no-config', '--outputDir', makeTree({}));
  assert.doesNotMatch(none.stdout, /Config:/);
  const other = writeJson(join(makeTree({}), 'strict.json'), { failOn: ['GPL-3.0'], ci: true });
  const picked = await cli('--path', root, '--config', other, '--outputDir', outputDir);
  assert.match(picked.stdout, /^Config: .*strict\.json$/m);
  assert.match(picked.stdout, /^Policy: passed \(rules from .*strict\.json\)$/m);
  // config errors fail before any work
  writeJson(join(root, 'license-tracker.json'), { onlyAlow: ['MIT'] });
  await assert.rejects(cli('--path', root), /Did you mean "onlyAllow"/);
});

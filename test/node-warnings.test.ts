import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { makePnpmProject } from './helpers';

const exec = promisify(execFile);

test('no Node deprecation warning reaches the user (DEP0187 from the scanner on Node 24)', async () => {
  // pnpm layout: the scanner meets packages it can't place and passes fs.existsSync an undefined path
  const root = makePnpmProject({
    prod: ['a'],
    packages: [{ name: 'a', deps: ['b'] }, { name: 'b' }],
  });
  const { stderr } = await exec(process.execPath, [
    '--import',
    'tsx',
    'bin/npm-tracker.ts',
    '--path',
    root,
  ]);
  assert.doesNotMatch(stderr, /DEP0187|DeprecationWarning/);
});

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import { strToU8, zipSync } from 'fflate';
import { run } from '../src/index';
import { makeFixture } from './helpers';

const exec = promisify(execFile);

test('the JSON report is 2-space indented and ends with a line break', async () => {
  const { outputFolder } = await run({ path: makeFixture() });
  const text = readFileSync(join(outputFolder, 'npm_licenses.json'), 'utf8');
  assert.ok(text.startsWith('{\n  "license": {\n'), text.slice(0, 30));
  assert.ok(text.endsWith('}\n'), JSON.stringify(text.slice(-5)));
});

test('a package.json saved with a byte order mark (BOM) is read like any other', async () => {
  const root = makeFixture();
  const file = join(root, 'package.json');
  writeFileSync(file, `\uFEFF${readFileSync(file, 'utf8')}`);
  const { outputFolder } = await run({ path: root });
  const report = JSON.parse(readFileSync(join(outputFolder, 'npm_licenses.json'), 'utf8'));
  // the project's own name and dependencies were read: fx itself is not listed and foo is direct
  assert.equal(report.license.packages['foo:1.0.0'].dependencyType, 'direct');
  assert.equal(report.license.packages['fx:1.0.0'], undefined);
});

test('thousands of license files from zip archives are copied even with a low open-file limit', {
  skip: process.platform === 'win32' && 'ulimit is a POSIX shell feature',
}, async () => {
  // Plug'n'Play license files live inside zip archives and are written out with writeFile, which keeps
  // each file open across several steps. Starting all 2,000 writes at once fails with EMFILE under this
  // limit, so the copy must queue them.
  const COUNT = 2000;
  const work = mkdtempSync(join(tmpdir(), 'nlt-emfile-'));
  const zip = join(work, 'cache.zip');
  const entries: Record<string, Uint8Array> = {};
  const files: Record<string, string> = {};
  for (let i = 0; i < COUNT; i++) {
    entries[`node_modules/p${i}/LICENSE`] = strToU8(`MIT ${i}`);
    files[`p${i}@1.0.0`] = `${zip}/node_modules/p${i}/LICENSE`;
  }
  writeFileSync(zip, zipSync(entries, { level: 0 }));
  const plan = join(work, 'files.json');
  writeFileSync(plan, JSON.stringify(files));
  const out = join(work, 'out');
  mkdirSync(out);
  const script = `require('./src/npm-license-tracker').copyLicenseFiles(${JSON.stringify(out)}, require(${JSON.stringify(plan)})).catch((e) => { console.error(String(e)); process.exit(1); })`;
  // the script goes through the environment, so no shell quoting can change it
  await exec('/bin/sh', ['-c', 'ulimit -n 64 && exec "$NODE" --import tsx -e "$SCRIPT"'], {
    env: { ...process.env, NODE: process.execPath, SCRIPT: script },
  });
  const copies = readdirSync(join(out, 'licenses'));
  assert.equal(copies.length, COUNT);
  assert.equal(readFileSync(join(out, 'licenses', 'p1999@1.0.0'), 'utf8'), 'MIT 1999');
});

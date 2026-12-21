import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { run } from '../src/index';
import { makeTree } from './helpers';

const MIT_TEXT =
  'Permission is hereby granted, free of charge, to any person obtaining a copy\nof this software...';

test('a README is the license file only when it contains license text', async () => {
  const pkg = (name: string) => ({ name, version: '1.0.0', license: 'MIT' });
  const root = makeTree({
    'package.json': {
      name: 'app',
      version: '1.0.0',
      dependencies: { only: '1', text: '1', both: '1' },
    },
    'node_modules/only/package.json': pkg('only'),
    'node_modules/text/package.json': pkg('text'),
    'node_modules/both/package.json': pkg('both'),
  });
  // names the license, but holds none of its text: nothing to attribute with
  writeFileSync(
    join(root, 'node_modules/only/README.md'),
    '# only\n\n## License\n\nMIT © someone\n',
  );
  // the license text, wrapped across lines inside the README
  writeFileSync(join(root, 'node_modules/text/README.md'), `# text\n\n## License\n\n${MIT_TEXT}\n`);
  // a real LICENSE file always wins over the README
  writeFileSync(join(root, 'node_modules/both/README.md'), '# both\n');
  writeFileSync(join(root, 'node_modules/both/LICENSE'), MIT_TEXT);

  const { outputFolder } = await run({ path: root });
  const pk = JSON.parse(readFileSync(join(outputFolder, 'npm_licenses.json'), 'utf8')).license
    .packages;
  assert.equal(pk['only:1.0.0']['license file'], 'none');
  assert.equal(pk['only:1.0.0'].licenses, 'MIT'); // the license itself is unaffected
  assert.match(pk['text:1.0.0']['license file'], /README\.md$/);
  assert.match(pk['both:1.0.0']['license file'], /LICENSE$/);
  assert.ok(!existsSync(join(outputFolder, 'licenses', 'only@1.0.0')));
  assert.ok(existsSync(join(outputFolder, 'licenses', 'text@1.0.0')));
});

test('several copies of one version: the same copy is reported on every run (the shallowest, then by path)', async () => {
  const pkg = (name: string, extra = {}) => ({ name, version: '1.0.0', license: 'MIT', ...extra });
  const parents = 'abcdefghij'.split('');
  const files: Record<string, object> = {
    'package.json': {
      name: 'app',
      version: '1.0.0',
      dependencies: { y: '1.0.0' }, // the parents are hoisted packages nobody here declares
    },
    // y is declared and installed at the top, and again (same version) under every parent
    'node_modules/y/package.json': pkg('y'),
  };
  for (const p of parents) {
    files[`node_modules/${p}/package.json`] = pkg(p, { dependencies: { x: '1.0.0', y: '1.0.0' } });
    files[`node_modules/${p}/node_modules/x/package.json`] = pkg('x');
    files[`node_modules/${p}/node_modules/y/package.json`] = pkg('y');
  }
  const root = makeTree(files);
  for (const p of parents) writeFileSync(join(root, `node_modules/${p}/node_modules/x/LICENSE`), p);
  writeFileSync(join(root, 'node_modules/y/LICENSE'), 'top');
  for (const p of parents) writeFileSync(join(root, `node_modules/${p}/node_modules/y/LICENSE`), p);
  const picked = new Set<string>();
  for (let i = 0; i < 20; i++) {
    const { outputFolder } = await run({
      path: root,
      outputDir: makeTree({}),
      licenseFiles: false,
    });
    const pk = JSON.parse(readFileSync(join(outputFolder, 'npm_licenses.json'), 'utf8')).license
      .packages;
    picked.add(
      `${pk['x:1.0.0']['license file'].slice(root.length)} ${pk['y:1.0.0']['license file'].slice(root.length)} ${pk['y:1.0.0'].dependencyType}`,
    );
  }
  assert.deepEqual(
    [...picked],
    ['/node_modules/a/node_modules/x/LICENSE /node_modules/y/LICENSE direct'],
  );
});

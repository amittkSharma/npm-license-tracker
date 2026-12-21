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

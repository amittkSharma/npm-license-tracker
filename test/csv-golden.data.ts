import type { LicenseReport, PackageEntry } from '../src/types';

/** Package entries whose values exercise CSV quoting: quotes, commas, line breaks, formulas, Unicode. */
const entry = (over: Partial<PackageEntry>): PackageEntry => ({
  'package name': 'plain',
  licenses: 'MIT',
  'download url': 'https://github.com/acme/plain',
  'license file': '/p/node_modules/plain/LICENSE',
  publisher: 'acme',
  description: 'A package',
  'programming language': 'JavaScript',
  'package version': '1.0.0',
  'publisher contact information': 'dev@acme.io',
  dependencyType: 'direct',
  ...over,
});

/** The report the CSV golden files were written from (with json2csv 5.0.7, before it was replaced). */
export const goldenReport: LicenseReport = {
  license: {
    path: '/p',
    packageManager: {
      name: 'pnpm',
      version: '9.15.9',
      source: 'node_modules/.modules.yaml',
      lockfile: 'pnpm-lock.yaml',
      lockfileVersion: '9.0',
      layout: 'pnpm-store',
    },
    packages: {
      'plain:1.0.0': entry({}),
      'quotes:1.0.0': entry({
        'package name': 'quotes',
        description: 'says "hi", and "bye"',
        publisher: '"Quoted" Inc.',
      }),
      'commas:1.0.0': entry({ 'package name': 'commas', description: 'a, b, c,' }),
      'lines:1.0.0': entry({
        'package name': 'lines',
        description: 'first line\nsecond line\r\nthird\rfourth',
      }),
      'formula:1.0.0': entry({
        'package name': 'formula',
        description: '=HYPERLINK("http://evil","click")',
        publisher: '+1 555',
        'publisher contact information': '@evil',
        licenses: '-MIT',
      }),
      '@scope-pkg:2.0.0': entry({
        'package name': '@scope-pkg',
        'package version': '2.0.0',
        dependencyType: 'transitive',
        'license file': 'none',
      }),
      'unicode:1.0.0': entry({
        'package name': 'unicode',
        description: 'ünïcödé 名前 🙂 tab\there',
        publisher: 'Zoë',
      }),
      'spaces:1.0.0': entry({ 'package name': 'spaces', description: '  padded  ' }),
      'license-expr:1.0.0': entry({
        'package name': 'license-expr',
        licenses: '(MIT OR Apache-2.0) AND BSD-3-Clause',
      }),
    },
  },
};

/** A report with no packages: the CSV is the header row alone. */
export const emptyReport: LicenseReport = { license: { path: '/p', packages: {} } };

/** No package manager recorded: its two columns are empty strings. */
export const noManagerReport: LicenseReport = {
  license: { path: '/p', packages: { 'plain:1.0.0': entry({}) } },
};

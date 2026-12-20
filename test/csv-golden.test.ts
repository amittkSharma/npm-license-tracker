import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { FORMATS } from '../src/formats';
import type { LicenseReport } from '../src/types';
import { emptyReport, goldenReport, noManagerReport } from './csv-golden.data';
import { parseCsv } from './helpers';

// The golden files were written by json2csv 5.0.7, the CSV writer before csv-stringify. Matching them byte for
// byte proves the switch changed nothing for anyone who reads or diffs the CSV.
const csv = FORMATS.find((f) => f.label === 'csv');
const render = (report: LicenseReport) =>
  csv?.render(report, { projectName: 'x', generatedAt: new Date(0) }) ?? '';
const golden = (name: string) => readFileSync(join(__dirname, 'fixtures', name), 'utf8');

test('CSV is byte-identical to the json2csv output: quotes, commas, line breaks, formulas, Unicode', () => {
  assert.equal(render(goldenReport), golden('golden.csv'));
});

test('CSV of a report without packages is the header row alone, byte-identical', () => {
  assert.equal(render(emptyReport), golden('golden-empty.csv'));
});

test('CSV with no package manager recorded writes its two columns as empty quoted values', () => {
  assert.equal(render(noManagerReport), golden('golden-no-manager.csv'));
});

test('CSV round-trips: every value reads back exactly (after the formula guard)', () => {
  const [header, ...rows] = parseCsv(render(goldenReport));
  const lines = rows.find((r) => r[0] === 'lines');
  assert.equal(lines?.[header.indexOf('description')], 'first line\nsecond line\r\nthird\rfourth');
  const quotes = rows.find((r) => r[0] === 'quotes');
  assert.equal(quotes?.[header.indexOf('description')], 'says "hi", and "bye"');
  const formula = rows.find((r) => r[0] === 'formula');
  assert.equal(formula?.[header.indexOf('description')], `'=HYPERLINK("http://evil","click")`);
  assert.equal(rows.length, Object.keys(goldenReport.license.packages).length);
});

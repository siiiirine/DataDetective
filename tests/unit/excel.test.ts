import { fileURLToPath } from 'node:url';
import readExcel, { readSheet } from 'read-excel-file/node';
import { describe, expect, it } from 'vitest';

// Pins the library behaviour the importer will rely on. The fixture was written by openpyxl.
const file = fileURLToPath(new URL('../fixtures/sheets.xlsx', import.meta.url));

describe('Excel reader', () => {
  it('lists every sheet, including empty ones', async () => {
    expect((await readExcel(file)).map((s) => s.sheet)).toEqual(['People', 'Totals & notes', 'Empty']);
  });

  it('keeps dates, leading zeros, accents, booleans and gaps', async () => {
    const rows = await readSheet(file, 'People', { trim: false });
    expect(rows[1]).toEqual([1, 'Ana', new Date('2024-03-04T00:00:00Z'), 91.5, true, '00123']);
    expect(rows[2]).toEqual([2, 'Zoë', new Date('2023-12-31T23:30:00Z'), null, false, '04567']);
  });

  it('keeps surrounding spaces only when trimming is turned off', async () => {
    expect((await readSheet(file, 'People', { trim: false }))[3]![1]).toBe('  Li ');
    expect((await readSheet(file, 'People'))[3]![1]).toBe('Li');
  });

  it('returns null for a formula with no stored result, which the importer must report', async () => {
    expect((await readSheet(file, 'Totals & notes'))[2]).toEqual(['South', null]);
  });
});

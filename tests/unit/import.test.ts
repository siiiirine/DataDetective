import { readFileSync } from 'node:fs';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ImportSettings } from '@/core/project';
import { cellText, findColumn, type Dataset } from '@/data/column';
import { parseDate, parseNumber } from '@/data/infer';
import { importFile } from '@/data/parse';
import { profileDataset } from '@/engine/profile';

const open = (text: string, settings: ImportSettings = {}, name = 'data.csv') =>
  importFile(name, new TextEncoder().encode(text).buffer, settings);
const cells = (data: Dataset, name: string) => Array.from({ length: data.rowCount }, (_, i) => cellText(findColumn(data, name), i));
const kinds = (data: Dataset) => Object.fromEntries(data.columns.map((c) => [c.name, c.kind]));
const fixture = (name: string) => {
  const file = readFileSync(new URL(`../fixtures/${name}`, import.meta.url));
  return new Uint8Array(file).buffer;
};

describe('delimited files', () => {
  it('reads quotes, delimiters inside quotes and line breaks inside quotes', async () => {
    const { dataset, report } = await open('name,note\r\n"Li, A","said ""hi"""\r\nBo,"two\r\nlines"\r\n');
    expect(cells(dataset, 'name')).toEqual(['Li, A', 'Bo']);
    expect(cells(dataset, 'note')).toEqual(['said "hi"', 'two\nlines']);
    expect(report).toMatchObject({ delimiter: ',', header: true, malformedCount: 0 });
  });

  it.each([[';'], ['\t'], ['|']])('detects %j as the delimiter', async (d) => {
    const { dataset, report } = await open(`a${d}b\n1${d}x, y, z\n2${d}w\n`);
    expect(report.delimiter).toBe(d);
    expect(dataset.columns).toHaveLength(2);
  });

  it('keeps and reports ragged records', async () => {
    const { dataset, report } = await open('a,b,c\n1,2,3\n4,5\n6,7,8,9\n10,11,12\n');
    expect(dataset.rowCount).toBe(4);
    expect(cells(dataset, 'c')).toEqual(['3', null, '8', '12']);
    expect(report.malformedCount).toBe(2);
    expect(report.malformed.map((m) => m.record)).toEqual([2, 3]);
    expect(report.malformed[1]!.content).toBe('6,7,8,9');
  });

  it('reports an unclosed quote', async () => {
    const { report } = await open('a,b\n1,"open\n2,3\n');
    expect(report.malformedCount).toBeGreaterThan(0);
  });

  it('names blank columns and separates repeated ones', async () => {
    const { dataset, report } = await open('x,,x\n1,2,3\n');
    expect(dataset.columns.map((c) => c.name)).toEqual(['x', 'Column 2', 'x (2)']);
    expect(report.notices).toHaveLength(2);
  });

  it('detects a file without a header, and obeys an explicit choice', async () => {
    expect((await open('1,2\n3,4\n')).dataset.rowCount).toBe(2);
    expect((await open('1,2\n3,4\n', { header: true })).dataset.columns[0]!.name).toBe('1');
  });

  it('reads any table back exactly, whatever the piece boundaries', async () => {
    const cell = fc.string({ unit: fc.constantFrom('a', 'é', '"', ',', '\n', ' ', '7') });
    await fc.assert(
      fc.asyncProperty(fc.array(fc.tuple(cell, cell), { minLength: 1, maxLength: 30 }), async (rows) => {
        const quote = (s: string) => `"${s.replaceAll('"', '""')}"`;
        const text = ['h1,h2', ...rows.map((r) => r.map(quote).join(','))].join('\n');
        const { dataset, report } = await open(text, { delimiter: ',', header: true, types: { h1: { kind: 'text' }, h2: { kind: 'text' } } });
        expect(cells(dataset, 'h1')).toEqual(rows.map((r) => r[0] || null));
        expect(cells(dataset, 'h2')).toEqual(rows.map((r) => r[1] || null));
        expect(report.malformedCount).toBe(0);
      }),
    );
  });

  it('reads files longer than one piece without losing or repeating rows', async () => {
    const n = 150_000;
    const text = 'i,t\n' + Array.from({ length: n }, (_, i) => `${i},"row, ${i % 9}"`).join('\n');
    const { dataset } = await open(text);
    const column = findColumn(dataset, 'i');
    expect(dataset.rowCount).toBe(n);
    expect('values' in column && column.values.every((v, i) => v === i)).toBe(true);
  });

  it.each([
    ['', /empty/],
    ['  \n \n', /empty/],
    ['a,b\n', /no rows/],
    ['\0\x01\x02binary', /binary/],
  ])('refuses %j with a clear message', async (text, message) => {
    await expect(open(text)).rejects.toMatchObject({ code: 'invalid-input', message: expect.stringMatching(message) as string });
  });
});

describe('encodings', () => {
  it('reads UTF-8 with a byte order mark, UTF-16 and Windows-1252', async () => {
    const latin = Uint8Array.from('ville,n\nOrléans,1\nBesançon,2\nSaint-Étienne,3\n', (c) => c.charCodeAt(0));
    const { dataset, report } = await importFile('x.csv', latin.buffer, {});
    expect(cells(dataset, 'ville')).toEqual(['Orléans', 'Besançon', 'Saint-Étienne']);
    expect(report.notices[0]).toMatch(/guessed/);
    const wide = new Uint8Array([0xff, 0xfe, ...[...'é,b\n1,2\n'].flatMap((c) => [c.charCodeAt(0), 0])]);
    expect((await importFile('x.csv', wide.buffer, {})).dataset.columns[0]!.name).toBe('é');
    expect((await open('\uFEFFa,b\n1,2\n')).dataset.columns[0]!.name).toBe('a');
  });
});

describe('type detection', () => {
  const one = async (values: string[], settings: ImportSettings = {}) => {
    const { dataset, report } = await open(['v', ...values].join('\n'), { delimiter: ';', header: true, ...settings });
    return { column: dataset.columns[0]!, inference: report.inferences['v']!, values: cells(dataset, 'v') };
  };

  it('keeps leading zeros as codes', async () => {
    expect((await one(['01234', '75001', '01234', '75001'])).column.kind).toBe('category');
  });

  it('reads thousands and decimal commas', async () => {
    expect((await one(['1,234.5', '12', '3,000,000'])).values).toEqual(['1234.5', '12', '3000000']);
    expect((await one(['3,14', '2,5', '10'])).values).toEqual(['3.14', '2.5', '10']);
    expect((await one(['1,234', '2,500'])).inference.reason).toMatch(/change this/);
  });

  it('lists text inside a numeric column instead of calling it missing', async () => {
    const { column, inference } = await one([...Array.from({ length: 39 }, (_, i) => String(i)), 'oops']);
    expect(column.kind).toBe('number');
    expect(column.unreadable).toEqual({ rows: Uint32Array.of(39), texts: ['oops'] });
    expect(inference.confidence).toBeCloseTo(0.975);
  });

  it('asks about ambiguous dates and never guesses', async () => {
    const { column, inference } = await one(['03/04/2025', '05/06/2025', '01/02/2025']);
    expect(column.kind).not.toBe('date');
    expect(inference.question).toBe('date-order');
    const chosen = await one(['03/04/2025'], { types: { v: { kind: 'date', dateOrder: 'mdy' } } });
    expect(chosen.values).toEqual(['2025-03-04']);
  });

  it('settles the date order when one value allows only one reading', async () => {
    expect((await one(['03/04/2025', '25/04/2025'])).values).toEqual(['2025-04-03', '2025-04-25']);
    expect((await one(['03/04/2025', '04/25/2025'])).values).toEqual(['2025-03-04', '2025-04-25']);
  });

  it('flags impossible dates', async () => {
    const { column } = await one(['2024-02-29', '2023-02-29', '2024-13-01']);
    expect(column.kind).toBe('date');
    expect(column.unreadable!.texts).toEqual(['2023-02-29', '2024-13-01']);
  });

  it('reports which texts were treated as missing, and lets the user change them', async () => {
    const { inference, values } = await one(['1', 'NA', '3', 'NA']);
    expect(values).toEqual(['1', null, '3', null]);
    expect(inference.missingTokens).toEqual([{ text: 'NA', count: 2 }]);
    expect((await one(['FR', 'NA', 'FR', 'NA'], { missingTokens: [] })).values).toEqual(['FR', 'NA', 'FR', 'NA']);
  });

  it('parses individual values', () => {
    expect([parseNumber('1e3'), parseNumber('-.5'), parseNumber('1.2.3'), parseNumber('-inf'), parseNumber('12abc')]).toEqual([1000, -0.5, null, -Infinity, null]);
    expect(parseDate('2024-03-10T01:30:00+02:00')!.ms).toBe(Date.UTC(2024, 2, 9, 23, 30));
    expect(parseDate('March 5, 2024 12:05 am')!.ms).toBe(Date.UTC(2024, 2, 5, 0, 5));
    expect(parseDate('5 Mar 2024')!.ms).toBe(Date.UTC(2024, 2, 5));
    expect(parseDate('0099-01-01')!.ms).toBe(new Date('0099-01-01T00:00:00Z').getTime());
    expect(parseDate('hello')).toBeNull();
  });
});

describe('other formats', () => {
  it('reads an Excel workbook, with a choice of sheet', async () => {
    const { dataset, report } = await importFile('sheets.xlsx', fixture('sheets.xlsx'), {});
    expect(report.sheets).toEqual(['People', 'Totals & notes', 'Empty']);
    expect(cells(dataset, 'joined')).toEqual(['2024-03-04', '2023-12-31 23:30:00', '1999-01-01']);
    expect(cells(dataset, 'code')).toEqual(['00123', '04567', null]);
    expect(cells(dataset, 'name')[2]).toBe('  Li ');
    const totals = await importFile('sheets.xlsx', fixture('sheets.xlsx'), { sheet: 'Totals & notes' });
    expect(cells(totals.dataset, 'total')).toEqual(['10', null]);
    await expect(importFile('sheets.xlsx', fixture('sheets.xlsx'), { sheet: 'Empty' })).rejects.toThrow(/empty/);
  });

  it('leaves out title rows above an Excel table', async () => {
    const { dataset, report } = await importFile('titled.xlsx', fixture('titled.xlsx'), {});
    expect(dataset.columns.map((c) => c.name)).toEqual(['name', 'mark', 'passed on']);
    expect(dataset.rowCount).toBe(8);
    expect(cells(dataset, 'mark')[0]).toBe('10');
    // Counted as pandas does, blank rows included, because the notebook skips the same rows.
    expect([3, 4]).toContain(report.skip);
    expect(report.above).toEqual(['Exam results, spring', 'Prepared by the office']);
  });

  it('reads Parquet written by Apache Arrow', async () => {
    const { dataset } = await importFile('types.parquet', fixture('types.parquet'), {});
    expect(cells(dataset, 'id')).toEqual(['1', '2', '3', '4']);
    expect(cells(dataset, 'when')).toEqual(['2024-01-02 03:04:05', null, '2024-01-04', '2024-01-05']);
    expect(cells(dataset, 'x')).toEqual(['1.5', null, 'Infinity', '-2']);
    expect(cells(dataset, 'ok')).toEqual(['true', 'false', null, 'true']);
  });

  it('reads JSON lists, nested fields, columns, wrapped lists and JSON Lines', async () => {
    const list = await open('[{"a":1,"p":{"q":"x"}},{"b":true},{"a":3}]', {}, 'd.json');
    expect(cells(list.dataset, 'a')).toEqual(['1', null, '3']);
    expect(cells(list.dataset, 'p.q')).toEqual(['x', null, null]);
    expect((await open('{"a":[1,2],"b":[3,4]}', {}, 'd.json')).dataset.rowCount).toBe(2);
    expect((await open('{"n":1,"rows":[{"a":1}]}', {}, 'd.json')).report.notices[0]).toMatch(/"rows"/);
    const lines = await open('{"a":1}\nbroken\n{"a":3}\n', {}, 'd.jsonl');
    expect(cells(lines.dataset, 'a')).toEqual(['1', null, '3']);
    expect(lines.report.malformedCount).toBe(1);
  });

  it('refuses unsuitable files', async () => {
    await expect(open('{"a":', {}, 'd.json')).rejects.toThrow(/not valid JSON/);
    await expect(open('5', {}, 'd.json')).rejects.toThrow(/not a table/);
    await expect(open('x', {}, 'd.xlsx')).rejects.toThrow(/damaged/);
    const old = Uint8Array.of(0xd0, 0xcf, 0x11, 0xe0, 1, 2);
    await expect(importFile('d.xls', old.buffer, {})).rejects.toMatchObject({ code: 'unsupported' });
  });
});

describe('profile', () => {
  it('summarises each kind of column', async () => {
    const rows = Array.from({ length: 40 }, (_, i) => `${i + 1},${i % 4 === 0 ? '' : i},${['red', 'blue'][i % 2]},2024-01-${String((i % 28) + 1).padStart(2, '0')}`);
    const { dataset } = await open(['row_id,x,colour,day', ...rows].join('\n'));
    expect(kinds(dataset)).toEqual({ row_id: 'number', x: 'number', colour: 'category', day: 'date' });
    const [id, x, colour, day] = profileDataset(dataset);
    expect(id!.roles[0]!.role).toBe('identifier');
    expect(x).toMatchObject({ missing: 10, unreadable: 0, distinct: 30, roles: [] });
    expect(colour!.top).toEqual([{ value: 'blue', count: 20 }, { value: 'red', count: 20 }]);
    expect(day!.dates).toMatchObject({ medianGapDays: 1, largestGapDays: 1 });
    expect(x!.histogram!.counts.reduce((a, b) => a + b)).toBe(30);
  });
});

import { describe, expect, it } from 'vitest';
import type { SeriesRequest } from '@/core/series';
import { createDataset, numberColumn, type DateColumn } from '@/data/column';
import { buildSeries, chooseStep, following, periodIndex, periodStart } from '@/engine/series';
import { stepOrder } from '@/core/series';

const dates = (texts: string[]): DateColumn => ({ kind: 'date', name: 'day', values: Float64Array.from(texts, (t) => (t ? Date.parse(t) : 0)), valid: Uint8Array.from(texts, (t) => (t ? 1 : 0)) });
const data = (texts: string[], values: (number | null)[]) => createDataset([dates(texts), numberColumn('v', values)]);
const request = (change: Partial<SeriesRequest> = {}): SeriesRequest => ({ time: 'day', value: 'v', measure: 'mean', step: null, ...change });
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

describe('periods', () => {
  it('start where the calendar says, before and after 1970', () => {
    for (const step of stepOrder) {
      for (const text of ['1899-12-31T23:59:59Z', '1969-12-29', '1970-01-01', '2024-02-29T13:30:00Z', '2025-12-31']) {
        const at = Date.parse(text);
        const p = periodIndex(at, step);
        expect(periodStart(p, step)).toBeLessThanOrEqual(at);
        expect(periodStart(p + 1, step)).toBeGreaterThan(at);
        expect(periodIndex(periodStart(p, step), step)).toBe(p);
      }
    }
    expect(iso(periodStart(periodIndex(Date.parse('2024-05-15'), 'quarter'), 'quarter'))).toBe('2024-04-01');
    expect(new Date(periodStart(periodIndex(Date.parse('2024-05-15'), 'week'), 'week')).getUTCDay()).toBe(1);
    expect(iso(periodStart(periodIndex(Date.parse('0050-05-15'), 'year'), 'year'))).toBe('0050-01-01');
  });
  it('are chosen from the spacing of the dates', () => {
    const spaced = (days: number, n: number) => Array.from({ length: n }, (_, i) => Date.UTC(2020, 0, 1) + i * days * 86_400_000);
    expect(chooseStep(spaced(1, 100))).toBe('day');
    expect(chooseStep(spaced(7, 100))).toBe('week');
    expect(chooseStep(spaced(30.44, 100))).toBe('month');
    expect(chooseStep(spaced(365.25, 50))).toBe('year');
    expect(chooseStep(spaced(1, 9000))).not.toBe('day');
  });
});

describe('series', () => {
  it('leaves empty periods empty, never zero', () => {
    const s = buildSeries(data(['2024-01-01', '2024-01-02', '2024-01-02', '2024-01-04', '2024-01-05', ''], [1, 2, 4, 8, null, 5]), request({ step: 'day' }));
    expect(s.values).toEqual([1, 3, null, 8]);
    expect(s).toMatchObject({ rows: 4, rowsTotal: 6, missing: 1 });
    expect(s.notes.join(' ')).toMatch(/1 of 4 days have no value.*2 rows without/s);
  });
  it('counts rows, and warns that a zero may be a gap', () => {
    const s = buildSeries(data(['2024-01-01', '2024-01-01', '2024-01-03'], [1, null, 3]), request({ value: null, measure: 'count', step: 'day' }));
    expect(s.values).toEqual([2, 0, 1]);
    expect(s.notes[0]).toMatch(/count as 0/);
  });
  it('leaves half-covered periods out of totals, but keeps them for averages', () => {
    const texts = Array.from({ length: 120 }, (_, i) => iso(Date.UTC(2024, 0, 10 + i))); // 10 January to 8 May
    const d = data(texts, texts.map(() => 1));
    expect(buildSeries(d, request({ measure: 'sum', step: 'month' })).values).toEqual([29, 31, 30]);
    expect(buildSeries(d, request({ step: 'month' })).values).toHaveLength(5);
  });
  it('continues with the right calendar periods', () => {
    const s = buildSeries(data(['2024-10-05', '2024-11-05', '2024-12-05'], [1, 2, 3]), request({ step: 'month' }));
    expect(following(s, 2).map(iso)).toEqual(['2025-01-01', '2025-02-01']);
  });
  it('explains what it cannot do', () => {
    expect(() => buildSeries(data(['2024-01-01'], [1]), request())).toThrow(/Fewer than three/);
    expect(() => buildSeries(data(['1900-01-01', '1950-01-01', '2024-01-01'], [1, 2, 3]), request({ step: 'hour' }))).toThrow(/longer period/);
    expect(() => buildSeries(data(['1900-01-01', '1950-01-01', '2024-01-01'], [1, 2, 3]), request({ time: 'v' }))).toThrow(/not a date/);
  });
});

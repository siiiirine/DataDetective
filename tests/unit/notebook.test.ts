// Runs the notebooks that the app writes in real Python, and compares every value with the app's own result.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import type { PyodideInterface } from 'pyodide';
import { analysisSchema, type AnalysisMethod } from '@/core/investigation';
import { sampleSize, powerOf, type StudyPlan } from '@/stats/power';
import { cellText } from '@/data/column';
import { importFile } from '@/data/parse';
import { analyse } from '@/engine/analyse';
import { buildNotebook, notebookFile } from '@/engine/notebook';
import { applyOperation } from '@/operations/apply';
import { operationSchema, type Operation } from '@/operations/schema';
import { projectSchema } from '@/storage/projects';

const packages = fileURLToPath(new URL('../../public/pyodide/', import.meta.url));
const encode = (text: string) => new TextEncoder().encode(text).buffer;

const csv = `code;when;price;size;group;shop;note;ok;before;after;zone;tools;hours;mood;sleep;paid;big;form
001;03/04/2024;"1.200,50";12 kg; red ;A;two words;yes;5,1;6,2;2024-01-05T10:00:00+02:00;"Excel;R";10;Low;High;12 €;1 200;2024/01/15 3:45:12 PM GMT+1
002;25/12/2023;"3,5";7 kg;Red;B;;no;4,2;4,1;2024-01-06T00:00:00Z;R;5-10;High;Low;€ 7,5;15 300;2024/01/15 11:05:00 AM GMT+1
003;14/02/2024;NA;9.5 kg;blue;A;one;yes;3,9;5,0;2024-01-07T12:30:00Z;"SPSS; Excel";about 12;Medium;Low;1 200,25 €;7;2024/01/16 9:00:00 AM GMT-3:30
004;;"8,25";1,200 kg;BLUE;C;three little words;no;6,0;7,5;;;15 hours;;Medium;;2 000 000;
005;01/01/2024;"2,0";3 kg;green;A;x;;5,5;5,4;2024-01-09T00:00:00Z;Excel;"2,5 h";High;High;3€;5;2024/02/01 1:00:00 PM GMT
005;01/01/2024;"2,0";3 kg;green;A;x;;5,5;5,4;2024-01-09T00:00:00Z;Excel;"2,5 h";High;High;3€;5;2024/02/01 1:00:00 PM GMT
006;30/06/2024;"900,0";4 kg;green;B;y;yes;4,8;6,6;2024-01-10T00:00:00Z;R;;Low;;8 €;;2024/02/02 12:00:00 AM GMT+1
007;30/06/2024;"7,0";5 kg;blue;B;"a, ""b""";no;5,0;5,9;2024-01-11T00:00:00Z;"R;SPSS";from 3 to 4;Medium;Medium;9 €;12;2024/02/03 12:30:00 PM GMT+1
008;01/07/2024;"6,5";6 kg;red;C;z;yes;4,4;4,9;2024-01-12T00:00:00Z;Excel;n/a?;Low;Low;10 €;13;2024/02/04 1:00:00 PM GMT+1
009;02/07/2024;"5,5";8 kg;red;unknown;z;no;4,6;6,1;2024-01-13T00:00:00Z;SPSS;8;High;High;11 €;14;2024/02/05 1:00:00 PM GMT+1
Total;;;;;;;;;;;;;;;;;
`;

const operations: Operation[] = [
  { type: 'trim-whitespace', columns: ['group'] },
  { type: 'merge-labels', column: 'group', mapping: [{ from: 'Red', to: 'red' }, { from: 'BLUE', to: 'blue' }] },
  { type: 'drop-labelled-rows', column: 'code', labels: ['Total'] },
  { type: 'drop-labelled-rows', column: 'none', labels: ['all of them'] },
  { type: 'drop-duplicates' },
  { type: 'extract-number', column: 'size' },
  { type: 'extract-number', column: 'hours', loose: true, comma: 'decimal' },
  { type: 'rename-column', column: 'none', to: 'never' },
  { type: 'extract-number', column: 'never', loose: true },
  { type: 'clear-unreadable', column: 'never' },
  { type: 'drop-labelled-rows', column: 'never', labels: ['broken'] },
  { type: 'split-choices', column: 'tools', separator: ';', options: ['Excel', 'R', 'SPSS'] },
  { type: 'order-labels', column: 'shop', labels: ['C', 'A', 'B'] },
  { type: 'add-column', name: 'score', from: { kind: 'score', column: 'mood', with: ['sleep'], method: 'mean', reversed: ['sleep'], levels: ['Low', 'Medium', 'High'], low: 1, high: 5 } },
  { type: 'add-column', name: 'total', from: { kind: 'score', column: 'before', with: ['after'], method: 'sum', reversed: ['after'], levels: null, low: 1, high: 7 } },
  { type: 'mark-missing', column: 'shop', values: ['unknown'] },
  { type: 'fill-missing', column: 'price', method: 'median' },
  { type: 'fill-missing', column: 'shop', method: 'mode' },
  { type: 'fill-missing', column: 'ok', method: 'mode' },
  { type: 'add-column', name: 'month', from: { kind: 'date-part', column: 'when', part: 'month' } },
  { type: 'add-column', name: 'weekday', from: { kind: 'date-part', column: 'when', part: 'weekday' } },
  { type: 'add-column', name: 'quarter', from: { kind: 'date-part', column: 'when', part: 'quarter' } },
  { type: 'add-column', name: 'hour', from: { kind: 'date-part', column: 'zone', part: 'hour' } },
  { type: 'add-column', name: 'per kg', from: { kind: 'combine', column: 'price', with: 'size', by: 'divided' } },
  { type: 'add-column', name: 'gain', from: { kind: 'combine', column: 'after', with: 'before', by: 'minus' } },
  { type: 'add-column', name: 'nothing', from: { kind: 'combine', column: 'price', with: 'never', by: 'divided' } },
  { type: 'add-column', name: 'range', from: { kind: 'ranges', column: 'price', cuts: [5, 100] } },
  { type: 'add-column', name: 'words', from: { kind: 'text-size', column: 'note', unit: 'words' } },
  { type: 'add-column', name: 'letters', from: { kind: 'text-size', column: 'note', unit: 'characters' } },
  { type: 'fill-constant', column: 'note', value: 'it\'s "empty"' },
  { type: 'fill-constant', column: 'when', value: '2024-05-06' },
  { type: 'cap-outliers', column: 'price', multiplier: 1.5 },
  { type: 'transform', column: 'price', method: 'log1p' },
  { type: 'scale', column: 'size', method: 'standard' },
  { type: 'scale', column: 'before', method: 'min-max' },
  { type: 'scale', column: 'after', method: 'robust' },
  { type: 'convert-type', column: 'quarter', to: { kind: 'category' } },
  { type: 'convert-type', column: 'code', to: { kind: 'number' } },
  { type: 'rename-column', column: 'group', to: 'colour' },
  { type: 'filter-rows', filters: [{ column: 'colour', operator: 'not-equals', value: 'green' }, { column: 'when', operator: 'greater', value: '2023-01-01' }, { column: 'note', operator: 'contains', value: 'W' }] },
  { type: 'fill-missing', column: 'zone', method: 'forward' },
  { type: 'drop-missing-rows', columns: ['zone', 'month'] },
  { type: 'drop-columns', columns: ['nothing'] },
].map((op) => op as Operation);
it('covers every kind of cleaning step', () => {
  const kinds = operationSchema.options.map((o) => o.shape.type.value);
  expect(kinds.filter((kind) => !operations.some((op) => op.type === kind))).toEqual([]);
});

const project = (extra: object) =>
  projectSchema.parse({ id: 'x', name: 'Shop *orders*', createdAt: 0, updatedAt: 0, source: { fileName: 'orders.csv', bytes: 1, sha256: 'a'.repeat(64) }, rows: 1, columns: 1, settings: {}, history: [], applied: 0, ...extra });

describe.runIf(existsSync(`${packages}pyodide-lock.json`))('the Python notebook', () => {
  let python: PyodideInterface;
  beforeAll(async () => {
    const { loadPyodide } = await import('pyodide');
    python = await loadPyodide({ packageCacheDir: packages, stdout: () => undefined });
    await python.loadPackage(['statsmodels'], { messageCallback: () => undefined });
  }, 90_000);

  /** Runs every cell that does not draw, in a fresh set of names. */
  function run(cells: ReturnType<typeof buildNotebook>, file: string, content: string | Uint8Array) {
    (python.FS as { writeFile: (name: string, data: string | Uint8Array) => void }).writeFile(file, content);
    const scope = python.toPy({}) as { get: (name: string) => unknown; destroy: () => void };
    for (const cell of cells.filter((c) => c.type === 'code' && !c.draws)) {
      try {
        python.runPython(cell.text, { globals: scope as never });
      } catch (error) {
        throw new Error(`${cell.text}\n${String(error)}`, { cause: error });
      }
    }
    return scope;
  }
  const table = (scope: unknown) =>
    JSON.parse(
      python.runPython(
        `import json, pandas as pd
def write(v):
    if pd.isna(v): return None
    if isinstance(v, pd.Timestamp): return v.strftime("%Y-%m-%d" if v == v.normalize() else "%Y-%m-%d %H:%M:%S")
    if isinstance(v, bool) or type(v).__name__ == "bool": return "true" if v else "false"
    return v if isinstance(v, str) else float(v)
json.dumps([list(df.columns), [[write(v) for v in row] for row in df.astype(object).itertuples(index=False)]])`,
        { globals: scope as never },
      ) as string,
    ) as [string[], (string | number | null)[][]];

  it('repeats the reading and every kind of cleaning step', async () => {
    const settings = { types: { none: { kind: 'number' as const } } };
    const text = `Orders of the shop\n\n${csv.split('\n').map((l, i) => (l ? `${l};${i === 0 ? 'none' : i === 3 ? 'broken' : i === 4 ? 'about 3-4' : i === 7 ? 'all of them' : 0}` : l)).join('\n')}`;
    const { dataset, report } = await importFile('orders.csv', encode(text), settings);
    expect(Object.fromEntries(dataset.columns.map((c) => [c.name, c.kind]))).toMatchObject({ code: 'text', when: 'date', price: 'number', ok: 'boolean', before: 'number', zone: 'date', paid: 'number', big: 'number', form: 'date', mood: 'category', hours: 'text' });
    expect(report).toMatchObject({ skip: 2, above: ['Orders of the shop'] });
    let current = dataset;
    // Step by step, so that a difference names the step that caused it.
    const cells = (count: number) => buildNotebook({ project: project({ settings, history: operations.slice(0, count), applied: count }), report, original: dataset.columns.map(({ name, kind }) => ({ name, kind })), appVersion: '2', generatedAt: 0 });
    for (let count = 0; count <= operations.length; count++) {
      if (count > 0) current = applyOperation(current, operations[count - 1]!);
      const scope = run(cells(count), 'orders.csv', text);
      const [names, rows] = table(scope);
      const step = JSON.stringify(operations[count - 1] ?? 'reading');
      expect(names, step).toEqual(current.columns.map((c) => c.name));
      expect(rows.length, step).toBe(current.rowCount);
      current.columns.forEach((column, j) => {
        for (let i = 0; i < rows.length; i++) {
          const [mine, theirs] = [cellText(column, i), rows[i]![j]!];
          const where = `${step} ${column.name} row ${i}`;
          if (column.kind === 'number' && mine !== null) expect(theirs, where).toBeCloseTo(Number(mine), 9);
          else expect(theirs === null ? null : String(theirs), where).toBe(mine);
        }
      });
      scope.destroy();
    }
  }, 60_000);

  it('gets the same p-value for every test', async () => {
    const levels = ['Never', 'Rarely', 'Sometimes', 'Often', 'Always'];
    const rows = Array.from({ length: 60 }, (_, i) => {
      const a = Math.round(1000 * Math.sin(i * 1.7) + i * 11) / 100;
      const b = Math.round(100 * (a * 0.5 + 4 * Math.cos(i * 2.3))) / 100;
      return [a, i % 11 === 3 ? '' : b, i % 2 ? 'left' : 'right', ['x', 'y', 'z'][i % 3], (i * 7) % 5 < 2 ? 'yes' : 'no', Math.round(100 * (a * 0.8 + 3 * Math.sin(i * 3.1) + (i % 3))) / 100, (i * 5) % 7 < 3 ? 'yes' : 'no', levels[(i * 3) % 5], levels[Math.min(4, ((i * 3) % 5) + (i % 4 === 0 ? 1 : 0))], levels[Math.max(0, ((i * 3) % 5) - (i % 4 === 1 ? 2 : 0))]].join(',');
    });
    const text = `a,b,side,kind,passed,c,again,q1,q2,q3\n${rows.join('\n')}\n`;
    const { dataset, report } = await importFile('t.csv', encode(text), {});
    const cases: [AnalysisMethod, string, string[], object?][] = [
      ['one-sample-t', 'a', [], { reference: 2 }], ['paired-t', 'a', ['b']], ['wilcoxon', 'a', ['b']], ['welch-t', 'b', ['side']], ['mann-whitney', 'b', ['side']], ['anova', 'a', ['kind']],
      ['welch-anova', 'b', ['kind']], ['kruskal-wallis', 'b', ['kind']], ['brown-forsythe', 'a', ['kind']], ['normality', 'a', []], ['chi-square', 'kind', ['side']], ['fisher-exact', 'passed', ['side']],
      ['one-proportion', 'passed', [], { reference: 0.3, success: 'true' }], ['two-proportions', 'passed', ['side']], ['pearson', 'a', ['b']], ['spearman', 'a', ['b']], ['kendall', 'a', ['b']],
      ['regression', 'a', ['b', 'kind', 'passed']], ['regression', 'a', ['b'], { curved: true }], ['welch-t', 'a', ['b'], { gaps: 'b' }],
      ['two-way-anova', 'a', ['kind', 'side']], ['ancova', 'c', ['kind', 'a', 'side']], ['repeated-anova', 'a', ['b', 'c']], ['mixed-anova', 'a', ['kind', 'b', 'c']], ['friedman', 'a', ['b', 'c']],
      ['mcnemar', 'passed', ['again']], ['logistic', 'passed', ['a', 'kind']], ['logistic', 'side', ['a', 'c'], { curved: true, success: 'left' }], ['logistic', 'b', ['a'], { gaps: 'b' }],
      ['spearman', 'q1', ['a']], ['kruskal-wallis', 'q1', ['kind']], ['mann-whitney', 'q2', ['side']], ['friedman', 'q1', ['q2', 'q3']], ['wilcoxon', 'q1', ['q3']],
    ];
    expect(dataset.columns.find((c) => c.name === 'q1')).toMatchObject({ kind: 'category', levels });
    const entries = cases.map(([method, outcome, others, extra], i) => {
      const analysis = analysisSchema.parse({ method, outcome, others, ...extra });
      const { finding, interpretation } = analyse(dataset, analysis, 'v');
      return { id: String(i), type: 'test' as const, at: 0, analysis, finding, interpretation };
    });
    const investigations = [{ id: 'i', question: 'Is `a` *different*?', hypothesis: '', createdAt: 0, verdict: 'open', start: null, entries }];
    const cells = buildNotebook({ project: project({ source: { fileName: 't.csv', bytes: 1, sha256: 'a'.repeat(64) }, investigations }), report, original: dataset.columns.map(({ name, kind }) => ({ name, kind })), appVersion: '2', generatedAt: 0 });
    const printed: string[] = [];
    python.setStdout({ batched: (s) => printed.push(s) });
    run(cells, 't.csv', text).destroy();
    const values = printed.flatMap((s) => (s.startsWith('p = ') ? [Number(s.slice(4))] : []));
    expect(values).toHaveLength(cases.length);
    cases.forEach(([method], i) => expect(values[i], `${method} ${i}`).toBeCloseTo(entries[i]!.finding.test!.p, 6));
  }, 60_000);

  it('reads JSON and files with rows that are too long', async () => {
    const json = '[{"a":1,"b":{"c":"x"}},{"a":2.5,"b":{"c":null}},{"a":null,"b":{"c":"y"}}]';
    const long = 'a,b\n1,x\n2,y,extra\n3\n';
    for (const [name, text] of [['d.json', json], ['long.csv', long]] as const) {
      const { dataset, report } = await importFile(name, encode(text), {});
      const cells = buildNotebook({ project: project({ source: { fileName: name, bytes: 1, sha256: 'a'.repeat(64) } }), report, original: dataset.columns.map((c) => ({ name: c.name, kind: c.kind })), appVersion: '2', generatedAt: 0 });
      const [names, rows] = table(run(cells, name, text));
      expect(names).toEqual(dataset.columns.map((c) => c.name));
      expect(rows.map((r) => r.map((v) => (v === null ? null : String(v))))).toEqual(rows.map((_, i) => dataset.columns.map((c) => cellText(c, i))));
    }
  }, 60_000);

  it('plans studies as statsmodels does', () => {
    const base: StudyPlan = { design: 'two-means', effect: 0.5, groups: 3, shares: [0.5, 0.75], margin: 0.05, spread: 1, population: null, alpha: 0.05, power: 0.8 };
    const ask = (code: string) => python.runPython(`from statsmodels.stats.power import TTestIndPower, TTestPower, FTestAnovaPower\n${code}`) as number;
    for (const [effect, n] of [[0.2, 30], [0.5, 64], [1.2, 9], [0.05, 4000]] as const) {
      expect(powerOf({ ...base, effect }, n)).toBeCloseTo(ask(`float(TTestIndPower().power(${effect}, ${n}, 0.05))`), 6);
      expect(powerOf({ ...base, design: 'paired', effect }, n)).toBeCloseTo(ask(`float(TTestPower().power(${effect}, ${n}, 0.05))`), 6);
      expect(powerOf({ ...base, design: 'anova', effect, groups: 4 }, n)).toBeCloseTo(ask(`float(FTestAnovaPower().power(${effect}, ${4 * n}, 0.05, 4))`), 6);
    }
    expect(sampleSize(base)).toBe(64);
  });

  it('writes a valid notebook and cannot be broken by names from a file', () => {
    const nasty = 'x"]\n# <img src=x> `';
    const cells = buildNotebook({ project: project({ name: nasty, history: [{ type: 'drop-columns', columns: [nasty] }], applied: 1 }), report: { format: 'csv', malformedCount: 0, malformed: [], notices: [], inferences: {}, delimiter: ',', header: true }, original: [{ name: nasty, kind: 'text' }, { name: 'b', kind: 'text' }], appVersion: '2', generatedAt: 0 });
    const file = JSON.parse(notebookFile(cells)) as { nbformat: number; cells: { source: string[] }[] };
    expect(file.nbformat).toBe(4);
    expect(file.cells.map((c) => c.source.join(''))).toEqual(cells.map((c) => c.text));
    expect(cells.filter((c) => c.type === 'markdown').some((c) => /(?<!\\)<img/.test(c.text))).toBe(false);
    const [names] = table(run(cells, 'orders.csv', '"h",b\n1,2\n'));
    expect(names).toEqual(['b']);
  });
});

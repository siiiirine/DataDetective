import { cellText, type Dataset, type DictionaryColumn, type NumberColumn } from '@/data/column';
import { firstOccurrences, sameContent } from '@/data/duplicates';
import { parseNumber } from '@/data/infer';
import { looseNumber, outlierFences, splitAnswers, unitNumber } from '@/operations/apply';
import type { Operation } from '@/operations/schema';
import { categoryCounts, type ColumnProfile } from './profile';

export type Severity = 'high' | 'medium' | 'low' | 'info';
export interface Issue {
  id: string;
  check: string;
  severity: Severity;
  /** "measurement" is a fact about the file; "heuristic" is a rule of thumb that may be wrong. */
  kind: 'measurement' | 'heuristic';
  column: string | null;
  title: string;
  explanation: string;
  affected: number;
  total: number;
  examples: { row: number; value: string }[];
  /** Possible corrections, the most cautious suitable one first. May be empty. */
  fixes: { label: string; operation: Operation }[];
}

export interface Score {
  name: string;
  value: number;
  formula: string;
  bad: number;
  total: number;
}
export interface QualityReport {
  issues: Issue[];
  scores: Score[];
}

const severityOrder: Record<Severity, number> = { high: 0, medium: 1, low: 2, info: 3 };
const exampleLimit = 5;

/** Same label apart from case, accents, spacing, hyphens, underscores or a final full stop. */
export function labelKey(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[\s_-]+/g, ' ').trim().replace(/\.$/, '');
}

export function inspectQuality(data: Dataset, profiles: ColumnProfile[], now: number): QualityReport {
  const issues: Issue[] = [];
  const total = data.rowCount;
  const add = (issue: Omit<Issue, 'id' | 'total' | 'examples' | 'fixes'> & Partial<Pick<Issue, 'examples' | 'fixes'>>) =>
    issues.push({ id: `${issue.check}:${issue.column ?? ''}`, total, examples: [], fixes: [], ...issue });

  const first = firstOccurrences(data);
  const repeated = rowsWhere(total, (row) => first[row] !== row);
  if (repeated.count > 0) {
    add({
      check: 'duplicate-rows',
      severity: repeated.count / total > 0.05 ? 'high' : 'medium',
      kind: 'measurement',
      column: null,
      title: 'Repeated rows',
      explanation: 'These rows are identical to an earlier row in every column. They may be copies, or separate events that happen to match.',
      affected: repeated.count,
      examples: repeated.first.map((row) => ({ row: data.rowIds[row]! + 1, value: `same as row ${data.rowIds[first[row]!]! + 1}` })),
      fixes: [{ label: 'Remove repeats', operation: { type: 'drop-duplicates' } }],
    });
  }

  inspectSummaryRows(data, add);

  let untidyText = 0;
  let textCells = 0;
  let invalidCells = 0;
  let presentCells = 0;

  const names = new Set(data.columns.map((c) => c.name));
  data.columns.forEach((column, index) => {
    const profile = profiles[index]!;
    const name = column.name;
    const present = total - profile.missing - profile.unreadable;
    const isIdentifier = profile.roles.some((r) => r.role === 'identifier');
    const examples = (test: (row: number) => boolean) =>
      rowsWhere(total, test).first.map((row) => ({ row: data.rowIds[row]! + 1, value: cellText(column, row) ?? 'missing' }));
    presentCells += present + profile.unreadable;
    invalidCells += profile.unreadable + (profile.numeric?.infinite ?? 0);

    // Columns split from a question are empty where the question is, which is reported there.
    const split = names.has(name.slice(0, Math.max(0, name.lastIndexOf(': '))));
    if (profile.missing > 0 && !split) {
      const share = profile.missing / total;
      const drop = { label: 'Remove the column', operation: { type: 'drop-columns' as const, columns: [name] } };
      const fillLabel: Issue['fixes'][number] =
        column.kind === 'number'
          ? { label: 'Fill with the median', operation: { type: 'fill-missing', column: name, method: 'median' } }
          : 'codes' in column
            ? { label: 'Label as "Unknown"', operation: { type: 'fill-constant', column: name, value: 'Unknown' } }
            : { label: 'Fill with the most frequent value', operation: { type: 'fill-missing', column: name, method: 'mode' } };
      const dropRows = { label: 'Remove these rows', operation: { type: 'drop-missing-rows' as const, columns: [name] } };
      const fixes = present === 0 || share > 0.6 ? [drop] : isIdentifier ? [dropRows] : share < 0.05 ? [dropRows, fillLabel] : [fillLabel, dropRows];
      add({
        check: 'missing',
        severity: share > 0.4 ? 'high' : share > 0.05 ? 'medium' : 'low',
        kind: 'measurement',
        column: name,
        title: present === 0 ? 'Column is empty' : 'Missing values',
        explanation:
          'Ask why these are missing before changing them. If the reason is related to the value itself, both filling and removing can mislead.',
        affected: profile.missing,
        examples: examples((row) => column.valid[row] !== 1),
        fixes,
      });
    }

    if (column.unreadable) {
      const { rows, texts } = column.unreadable;
      const comma = decimals(texts);
      const readable = column.kind === 'number' ? texts.filter((text) => looseNumber(text, comma) !== null).length : 0;
      const isDate = column.kind === 'date';
      add({
        check: isDate ? 'impossible-dates' : 'mixed-types',
        severity: rows.length / total > 0.01 ? 'high' : 'medium',
        kind: 'measurement',
        column: name,
        title: isDate ? 'Impossible or unreadable dates' : 'Values that do not fit the type',
        explanation: isDate
          ? 'These are not dates that exist, or are written differently from the rest. They are left out of calculations.'
          : `Most values are of type ${column.kind === 'boolean' ? 'yes/no' : column.kind}, but these are not. They are left out of calculations.`,
        affected: rows.length,
        examples: Array.from(rows.subarray(0, exampleLimit), (row, i) => ({ row: data.rowIds[row]! + 1, value: texts[i]! })),
        fixes: [
          ...(readable > rows.length / 2 ? [{ label: 'Read numbers and ranges', operation: { type: 'extract-number' as const, column: name, loose: true, comma } }] : []),
          { label: 'Treat as missing', operation: { type: 'clear-unreadable', column: name } },
          { label: 'Change the column to text', operation: { type: 'convert-type', column: name, to: { kind: 'text' } } },
        ],
      });
    }

    if (present > 0 && profile.distinct === 1) {
      add({
        check: 'constant',
        severity: 'medium',
        kind: 'measurement',
        column: name,
        title: 'Only one value',
        explanation: 'Every row with a value has the same one, so this column cannot explain any difference between rows.',
        affected: present,
        examples: examples((row) => column.valid[row] === 1).slice(0, 1),
        fixes: [{ label: 'Remove the column', operation: { type: 'drop-columns', columns: [name] } }],
      });
    } else if (profile.top && present >= 50 && profile.top[0]!.count / present >= 0.98) {
      add({
        check: 'near-constant',
        severity: 'low',
        kind: 'heuristic',
        column: name,
        title: 'Almost always the same value',
        explanation: `"${profile.top[0]!.value}" makes up at least 98% of the values. The rest may still matter, for example if they mark rare events.`,
        affected: profile.top[0]!.count,
      });
    }

    if (isIdentifier) {
      add({
        check: 'identifier',
        severity: 'info',
        kind: 'heuristic',
        column: name,
        title: 'Looks like an identifier',
        explanation: `${profile.roles[0]!.reason} Identifiers name rows rather than describe them, so averages and correlations mean nothing.`,
        affected: present,
        examples: examples((row) => column.valid[row] === 1).slice(0, 3),
      });
    }

    if ('codes' in column) {
      const counts = categoryCounts(column);
      textCells += present;
      untidyText += inspectLabels(column, counts, present, isIdentifier, profile, names, add, examples);
    } else if (column.kind === 'number' && !isIdentifier) inspectNumbers(column, profile, add, examples);
    else if (column.kind === 'date') {
      const early = Date.UTC(1900, 0, 1);
      const outside = (row: number) => column.valid[row] === 1 && (column.values[row]! > now || column.values[row]! < early);
      const found = rowsWhere(total, outside);
      if (found.count > 0) {
        add({
          check: 'unusual-dates',
          severity: 'low',
          kind: 'heuristic',
          column: name,
          title: 'Dates in the future or before 1900',
          explanation: 'These can be typing errors or placeholders. Future dates are normal for plans and deadlines.',
          affected: found.count,
          examples: examples(outside),
        });
      }
    }
  });

  for (let i = 0; i < data.columns.length; i++) {
    const twin = data.columns.slice(0, i).find((other) => sameContent(other, data.columns[i]!));
    if (!twin || profiles[i]!.distinct < 2) continue;
    const name = data.columns[i]!.name;
    add({
      check: 'duplicate-column',
      severity: 'medium',
      kind: 'measurement',
      column: name,
      title: `Same content as ${twin.name}`,
      explanation: 'Every row holds the same value in both columns, so one of them adds nothing.',
      affected: total,
      fixes: [{ label: `Remove ${name}`, operation: { type: 'drop-columns', columns: [name] } }],
    });
  }

  // Totals among the rows distort every other figure, so they come first.
  const urgent = (issue: Issue) => Number(issue.check !== 'summary-rows');
  issues.sort((a, b) => urgent(a) - urgent(b) || severityOrder[a.severity] - severityOrder[b.severity] || b.affected - a.affected);
  const missing = profiles.reduce((sum, p) => sum + p.missing, 0);
  const cells = total * data.columns.length;
  const score = (name: string, formula: string, bad: number, of: number): Score => ({ name, formula, bad, total: of, value: of === 0 ? 1 : 1 - bad / of });
  return {
    issues,
    scores: [
      score('Completeness', 'Share of all cells that are not missing', missing, cells),
      score('Uniqueness', 'Share of rows that do not repeat an earlier row', repeated.count, total),
      score('Validity', 'Share of filled cells that fit their column type and are finite', invalidCells, presentCells),
      score('Consistency', 'Share of text cells without stray spaces or competing spellings', untidyText, textCells),
    ],
  };
}

type Add = (issue: Omit<Issue, 'id' | 'total' | 'examples' | 'fixes'> & Partial<Pick<Issue, 'examples' | 'fixes'>>) => void;
type Examples = (test: (row: number) => boolean) => Issue['examples'];

/** Returns how many cells are untidy, for the consistency score. */
function inspectLabels(
  column: DictionaryColumn, counts: { value: string; count: number }[], present: number, isIdentifier: boolean, profile: ColumnProfile, names: ReadonlySet<string>, add: Add, examples: Examples,
): number {
  const name = column.name;
  const holds = (values: ReadonlySet<string>) => {
    const wanted = column.dictionary.map((text) => values.has(text));
    return (row: number) => column.valid[row] === 1 && wanted[column.codes[row]!]!;
  };
  const untidy = new Set<string>();

  const spaced = new Set(counts.filter(({ value }) => value !== value.trim().replace(/ {2,}/g, ' ')).map((c) => c.value));
  if (spaced.size > 0) {
    spaced.forEach((value) => untidy.add(value));
    add({
      check: 'whitespace',
      severity: 'low',
      kind: 'measurement',
      column: name,
      title: 'Extra spaces',
      explanation: 'Spaces at the start, at the end or doubled inside make equal labels look different.',
      affected: counts.reduce((sum, c) => sum + (spaced.has(c.value) ? c.count : 0), 0),
      examples: examples(holds(spaced)).map((e) => ({ ...e, value: `"${e.value}"` })),
      fixes: [{ label: 'Remove extra spaces', operation: { type: 'trim-whitespace', columns: [name] } }],
    });
  }

  const groups = new Map<string, { value: string; count: number }[]>();
  for (const entry of counts) {
    const key = labelKey(entry.value);
    if (key) groups.set(key, [...(groups.get(key) ?? []), entry]);
  }
  // Counts are sorted, so the first spelling in each group is the most frequent.
  const mapping = [...groups.values()].flatMap((group) => {
    const to = group[0]!.value.trim().replace(/\s+/g, ' ');
    return group.length < 2 ? [] : group.filter((g) => g.value !== to).map(({ value, count }) => ({ from: value, to, count }));
  });
  if (mapping.length > 0 && !isIdentifier) {
    mapping.forEach(({ from }) => untidy.add(from));
    add({
      check: 'inconsistent-labels',
      severity: 'medium',
      kind: 'heuristic',
      column: name,
      title: 'Different spellings of the same label',
      explanation: 'These labels differ only in capitals, accents, spacing or hyphens. They are counted as separate groups until merged.',
      affected: mapping.reduce((sum, m) => sum + m.count, 0),
      examples: mapping.slice(0, exampleLimit).map(({ from, to }) => ({ row: examples(holds(new Set([from])))[0]!.row, value: `"${from}" → "${to}"` })),
      fixes: [{ label: 'Merge spellings', operation: { type: 'merge-labels', column: name, mapping: mapping.map(({ from, to }) => ({ from, to })) } }],
    });
  }

  const several = isIdentifier ? null : severalAnswers(counts);
  const units = counts.map((c) => unitNumber(c.value));
  const known = units.filter((u) => u !== null);
  if (counts.length > 1 && known.length === counts.length && new Set(known.map((u) => u.unit)).size === 1) {
    add({
      check: 'numbers-with-units',
      severity: 'medium',
      kind: 'heuristic',
      column: name,
      title: `Numbers written with "${known[0]!.unit}"`,
      explanation: 'The unit makes these text, so they cannot be averaged or compared as quantities.',
      affected: present,
      examples: examples((row) => column.valid[row] === 1),
      fixes: [{ label: 'Read as numbers', operation: { type: 'extract-number', column: name } }],
    });
  } else if (!isIdentifier && looselyNumeric(counts, present)) {
    add({
      check: 'mixed-numbers',
      severity: 'high',
      kind: 'heuristic',
      column: name,
      title: 'Numbers written in different ways',
      explanation: 'People typed plain numbers, ranges or words around a number, so the column is read as text and cannot be averaged.',
      affected: present,
      examples: examples(holds(new Set(counts.filter((c) => parseNumber(c.value) === null).map((c) => c.value)))),
      fixes: [{ label: 'Read numbers and ranges', operation: { type: 'extract-number', column: name, loose: true, comma: decimals(counts.map((c) => c.value)) } }],
    });
  } else if (several && several.options.every((option) => names.has(`${name}: ${option}`))) {
    // Already split.
  } else if (!isIdentifier && several) {
    add({
      check: 'several-answers',
      severity: 'high',
      kind: 'heuristic',
      column: name,
      title: 'Several answers in one cell',
      explanation: `People could choose more than one answer, so every combination counts as its own label. Split them to see how often each of the ${several.options.length} answers was chosen.`,
      affected: present,
      examples: examples(holds(new Set(counts.filter((c) => c.value.includes(several.separator)).map((c) => c.value)))),
      fixes: [{ label: 'Split into yes/no columns', operation: { type: 'split-choices', column: name, ...several } }],
    });
  } else if (!isIdentifier && profile.distinct > 50 && column.kind === 'category') {
    add({
      check: 'high-cardinality',
      severity: 'info',
      kind: 'heuristic',
      column: name,
      title: `${profile.distinct} different labels`,
      explanation: 'So many groups are hard to compare and to use in models. Consider grouping related labels.',
      affected: present,
    });
  }

  const rare = new Set(counts.filter((c) => c.count <= Math.max(1, present * 0.005)).map((c) => c.value));
  if (!several && column.kind === 'category' && present >= 100 && rare.size > 0 && rare.size < counts.length) {
    add({
      check: 'rare-categories',
      severity: 'info',
      kind: 'heuristic',
      column: name,
      title: 'Rare labels',
      explanation: 'Each of these makes up at most 0.5% of the values. They may be typing errors or genuine rare cases.',
      affected: counts.reduce((sum, c) => sum + (rare.has(c.value) ? c.count : 0), 0),
      examples: examples(holds(rare)),
    });
  }
  return counts.reduce((sum, c) => sum + (untidy.has(c.value) ? c.count : 0), 0);
}

/** Commas mark decimals when one or two digits follow them. */
const decimals = (texts: string[]) => (texts.some((text) => /\d,\d{1,2}(?!\d)/.test(text)) ? ('decimal' as const) : ('thousands' as const));

type Counts = { value: string; count: number }[];
function looselyNumeric(counts: Counts, present: number): boolean {
  if (counts.length < 3) return false;
  const comma = decimals(counts.map((c) => c.value));
  const share = (test: (text: string) => boolean) => counts.reduce((sum, c) => sum + (test(c.value) ? c.count : 0), 0) / present;
  return share((text) => looseNumber(text, comma) !== null) >= 0.9 && share((text) => parseNumber(text, comma) !== null) >= 0.3;
}

/** Answers that people could combine freely, as forms export them. Null when the column looks like ordinary labels. */
export function severalAnswers(counts: Counts): { separator: string; options: string[] } | null {
  for (const separator of [';', ', ', ' | ', '\n']) {
    if (!counts.some((c) => c.value.includes(separator))) continue;
    const options = new Map<string, number>();
    const sizes = new Set<number>();
    for (const { value, count } of counts) {
      const parts = splitAnswers(value, separator);
      sizes.add(parts.length);
      for (const part of new Set(parts)) options.set(part, (options.get(part) ?? 0) + count);
    }
    const [n, total] = [options.size, [...options.values()].reduce((s, v) => s + v, 0)];
    const joined = counts.reduce((s, c) => s + (splitAnswers(c.value, separator).length > 1 ? c.count : 0), 0);
    const cells = counts.reduce((s, c) => s + c.count, 0);
    // "Paris, France" always has two parts. Chosen answers vary in number, repeat often and are few.
    if (n < 2 || n > 40 || sizes.size < 2 || joined < 0.1 * cells || total < 3 * n || [...options.keys()].some((o) => o.length > 100)) continue;
    return { separator, options: [...options].sort((a, b) => b[1] - a[1]).map(([option]) => option) };
  }
  return null;
}

const sums = /^(?:(?:grand|sub|sous|overall)[\s-]*)?totals?(?:\s+g[ée]n[ée]ral)?\s*:?$|^(?:average|mean|moyenne|somme|sum|المجموع|الإجمالي)\s*:?$/i;
const notes = /^(?:source|sources|notes?|n\.\s?b\.?|last updated|generated|remarque)\s*[:.]/i;
/** Rows such as "Total", which count others again, and notes under the table. */
function inspectSummaryRows(data: Dataset, add: Add): void {
  const total = data.rowCount;
  for (const column of data.columns) {
    const texts = new Map(Array.from(column.unreadable?.rows ?? [], (row, i) => [row, column.unreadable!.texts[i]!]));
    const known = 'codes' in column ? column.dictionary.map((text) => sums.test(text.trim())) : null;
    const labels = new Set<string>();
    const rows: number[] = [];
    for (let row = 0; row < total; row++) {
      const text = known && column.valid[row] === 1 ? (known[(column as DictionaryColumn).codes[row]!] || row >= total - 5 ? cellText(column, row) : null) : (texts.get(row) ?? null);
      if (text === null || !(sums.test(text.trim()) || (row >= total - 5 && notes.test(text.trim())))) continue;
      labels.add(text);
      rows.push(row);
    }
    if (rows.length === 0 || rows.length > total / 2 || labels.size > 20) continue;
    add({
      check: 'summary-rows',
      severity: 'high',
      kind: 'heuristic',
      column: column.name,
      title: 'Rows with totals or notes',
      explanation: 'These rows look like sums, averages or notes rather than data. If they stay, the values they sum up count twice.',
      affected: rows.length,
      examples: rows.slice(0, exampleLimit).map((row) => ({ row: data.rowIds[row]! + 1, value: cellText(column, row) ?? texts.get(row)! })),
      fixes: [{ label: 'Remove these rows', operation: { type: 'drop-labelled-rows', column: column.name, labels: [...labels] } }],
    });
    return;
  }
}

const plausible: { name: RegExp; low: number; high: number; what: string }[] = [
  { name: /(^|_|\b)age(_?years?)?$/i, low: 0, high: 120, what: 'Ages are normally between 0 and 120.' },
  { name: /(^|_|\b)lat(itude)?$/i, low: -90, high: 90, what: 'Latitudes lie between −90 and 90.' },
  { name: /(^|_|\b)(lon|lng|longitude)$/i, low: -180, high: 180, what: 'Longitudes lie between −180 and 180.' },
  { name: /(percent|percentage|pct)$/i, low: 0, high: 100, what: 'Percentages of a whole lie between 0 and 100.' },
  { name: /(^|_|\b)(count|quantity|qty|price|height|weight|distance|duration|population)$/i, low: 0, high: Infinity, what: 'This kind of quantity is not normally negative.' },
];
const placeholders = [-1, -9, -99, -999, -9999, -99999, 99, 999, 9999, 99999, 999999];

function inspectNumbers(column: NumberColumn, profile: ColumnProfile, add: Add, examples: Examples): void {
  const { name, values, valid } = column;
  const stats = profile.numeric!;
  const countWhere = (test: (value: number) => boolean) => {
    let n = 0;
    for (let i = 0; i < values.length; i++) if (valid[i] === 1 && test(values[i]!)) n++;
    return n;
  };
  if (stats.infinite > 0) {
    add({
      check: 'infinite',
      severity: 'high',
      kind: 'measurement',
      column: name,
      title: 'Infinite values',
      explanation: 'These usually come from dividing by zero. They are left out of calculations.',
      affected: stats.infinite,
      examples: examples((row) => valid[row] === 1 && !Number.isFinite(values[row])),
      fixes: [{ label: 'Treat as missing', operation: { type: 'mark-missing', column: name, values: ['Infinity', '-Infinity'] } }],
    });
  }
  const rule = plausible.find((r) => r.name.test(name));
  if (rule) {
    const outside = (value: number) => Number.isFinite(value) && (value < rule.low || value > rule.high);
    const affected = countWhere(outside);
    if (affected > 0) {
      add({
        check: 'suspicious-range',
        severity: 'medium',
        kind: 'heuristic',
        column: name,
        title: 'Values outside the expected range',
        explanation: `${rule.what} This check is based on the column name.`,
        affected,
        examples: examples((row) => valid[row] === 1 && outside(values[row]!)),
      });
    }
  }
  const fences = outlierFences(column, 3);
  const codes = placeholders.filter((code) => (code === stats.min || code === stats.max) && fences && (code < fences.low || code > fences.high) && countWhere((v) => v === code) >= 3);
  if (codes.length > 0) {
    add({
      check: 'placeholder',
      severity: 'high',
      kind: 'heuristic',
      column: name,
      title: `${codes.join(' and ')} may mean “missing”`,
      explanation: 'The value repeats, sits far from the rest, and is often used as a code for missing data. If so, it distorts every average.',
      affected: countWhere((v) => codes.includes(v)),
      examples: examples((row) => valid[row] === 1 && codes.includes(values[row]!)),
      fixes: [{ label: 'Treat as missing', operation: { type: 'mark-missing', column: name, values: codes.map(String) } }],
    });
  }
  if (fences) {
    const extreme = (value: number) => Number.isFinite(value) && !codes.includes(value) && (value < fences.low || value > fences.high);
    const affected = countWhere(extreme);
    if (affected > 0) {
      add({
        check: 'extreme-values',
        severity: 'low',
        kind: 'heuristic',
        column: name,
        title: 'Extreme values',
        explanation: 'These lie more than 3 times the interquartile range beyond the quartiles. An unusual value is not necessarily an error: check the examples first.',
        affected,
        examples: examples((row) => valid[row] === 1 && extreme(values[row]!)),
        fixes: [{ label: 'Limit to 3 × IQR', operation: { type: 'cap-outliers', column: name, multiplier: 3 } }],
      });
    }
  }
}

function rowsWhere(total: number, test: (row: number) => boolean): { count: number; first: number[] } {
  let count = 0;
  const first: number[] = [];
  for (let row = 0; row < total; row++) {
    if (!test(row)) continue;
    count++;
    if (first.length < exampleLimit) first.push(row);
  }
  return { count, first };
}


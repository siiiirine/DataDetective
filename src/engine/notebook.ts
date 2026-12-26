import type { Finding } from '@/core/finding';
import { analysisSchema, type Analysis } from '@/core/investigation';
import { defaultMissingTokens, type ColumnKind } from '@/core/project';
import type { ImportReport } from '@/data/parse';
import type { Filter } from '@/data/view';
import { describeOperation } from '@/operations/apply';
import type { Operation } from '@/operations/schema';
import { methods } from '@/stats/methods';
import type { Project } from '@/storage/projects';
import type { ChartSpec } from './chart';

export interface NotebookCell {
  type: 'markdown' | 'code';
  text: string;
  /** Drawing needs matplotlib, which the automatic checks of this file do not have. */
  draws?: boolean;
}
export interface NotebookInput {
  project: Project;
  report: ImportReport;
  /** Column names in the order of the file, before any cleaning. */
  original: { name: string; kind: ColumnKind }[];
  appVersion: string;
  generatedAt: number;
}

/** A Python literal. JSON strings are valid Python strings once these two separators are escaped. */
const py = (value: string | number | boolean | null): string =>
  value === null ? 'None' : typeof value === 'boolean' ? (value ? 'True' : 'False') : typeof value === 'number' ? (Number.isFinite(value) ? String(value) : value > 0 ? 'np.inf' : '-np.inf') : JSON.stringify(value).replace(/[\u2028\u2029\u007f]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
const list = (values: readonly (string | number)[]) => `[${values.map(py).join(', ')}]`;
/** Text from files must not break out of a comment or change the headings of the notebook. */
const line = (text: string) => text.replace(/\s+/g, ' ').trim();
const plain = (text: string) => line(text).replace(/([\\`*_[\]<>#|])/g, '\\$1');

const helpers = {
  to_number: `def to_number(text, decimal_comma=False, unit=""):
    """Reads numbers such as 1,200.5 and 1 200, or 1.200,5 when a comma marks the decimals."""
    text = text.astype("object").astype("string").str.strip()
    if unit:
        text = text.str.replace(unit, "", n=1, regex=False).str.strip()
    spaced = text.str.fullmatch(r"[+-]?\\d{1,3}(?:[ \\u00a0\\u202f]\\d{3})+(?:[.,]\\d+)?").fillna(False).astype(bool)
    text = text.mask(spaced, text.str.replace(r"[ \\u00a0\\u202f]", "", regex=True))
    if decimal_comma:
        fits = text.str.fullmatch(r"[+-]?(?:\\d+|\\d{1,3}(?:\\.\\d{3})+),\\d+").fillna(False).astype(bool)
        text = text.mask(fits, text.str.replace(".", "", regex=False).str.replace(",", ".", regex=False))
    else:
        fits = text.str.fullmatch(r"[+-]?\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?").fillna(False).astype(bool)
        text = text.mask(fits, text.str.replace(",", "", regex=False))
    return pd.to_numeric(text, errors="coerce").astype("float64")`,
  loose_number: `def loose_number(text, decimal_comma=False):
    """Reads "about 12" as 12, and "5-10" as its middle, 7.5."""
    amount = r"\\d+(?:[.,]\\d+)*"
    text = text.astype("object").astype("string").str.strip()
    ends = text.str.extract(rf"(?i)^\\D*?({amount})\\D*?\\s*(?:-|–|—|\\bto\\b|\\bà\\b|\\band\\b|\\bet\\b)\\s*({amount})\\D*$")
    low, high = to_number(ends[0], decimal_comma), to_number(ends[1], decimal_comma)
    middle = ((low + high) / 2).where(high >= low)
    lone = text.str.extract(rf"^(?:\\D*?\\s)?([+-]?{amount})\\D*$|^[^\\d+-]*({amount})\\D*$")
    lone = to_number(lone[0].fillna(lone[1]).where(ends[0].isna()), decimal_comma)
    return to_number(text, decimal_comma).fillna(middle).fillna(lone)`,
  to_date: `def to_date(text, day_first=True):
    """Reads dates. The day comes first in 03/04/2025 unless day_first is False. Times with a zone become UTC."""
    text = text.astype("object").astype("string").str.strip()
    # Forms write zones as GMT+1, which stands for +01:00 here.
    text = text.str.replace(r"(:\\d{2}(?:[.,]\\d+)?(?:\\s*[AaPp][Mm])?)\\s*(?:GMT|UTC)?([+-])(\\d{1,2})(?::?(\\d{2}))?$", lambda m: f"{m[1]}{m[2]}{int(m[3]):02d}:{m[4] or '00'}", regex=True)
    text = text.str.replace(r"\\s*(?:GMT|UTC)$", "+00:00", regex=True)
    year_first = text.str.match(r"\\d{4}").fillna(False).astype(bool)
    read = lambda part, first: pd.to_datetime(part, format="mixed", dayfirst=first, errors="coerce", utc=True)
    return read(text.where(year_first), False).fillna(read(text.where(~year_first), day_first)).dt.tz_localize(None)`,
  to_boolean: `def to_boolean(text):
    words = {"true": True, "yes": True, "y": True, "t": True, "1": True, "false": False, "no": False, "n": False, "f": False, "0": False}
    return text.astype("object").map(lambda v: words.get(str(v).strip().lower(), np.nan) if pd.notna(v) else np.nan).astype("object")`,
  as_text: `def as_text(column):
    """Writes values as text, with whole numbers as 5 and not 5.0."""
    def write(v):
        if pd.isna(v):
            return np.nan
        if isinstance(v, (bool, np.bool_)):
            return "true" if v else "false"
        if isinstance(v, pd.Timestamp):
            return v.strftime("%Y-%m-%d" if v == v.normalize() else "%Y-%m-%d %H:%M:%S")
        if isinstance(v, (int, float, np.number)):
            return str(int(v)) if float(v).is_integer() else repr(float(v))
        return str(v)
    return column.astype("object").map(write).astype("object")`,
  most_frequent: `def most_frequent(column):
    counts = column.value_counts(sort=False)
    best = counts[counts == counts.max()].index
    # Of several equally frequent values: the first label to appear, or the smallest number.
    return best[0] if isinstance(best[0], str) else min(best)`,
};
type Helper = keyof typeof helpers;

/** Python that repeats the reading, cleaning and tests of a project, for work that continues elsewhere. */
export function buildNotebook({ project, report, original, appVersion, generatedAt }: NotebookInput): NotebookCell[] {
  const used = new Set<Helper>();
  const use = (name: Helper) => {
    used.add(name);
    return name;
  };
  const kinds = new Map(original.map((c) => [c.name, c.kind]));
  const applied = project.history.slice(0, project.applied);
  // Some steps look at the text of cells that did not fit their type.
  const origins = new Map(original.map((c) => [c.name, c.name]));
  // The app's own reading of images and SPSS files cannot be repeated in a few lines, so its result is used.
  const fromTable = project.media !== null || report.format === 'sav';

  const convert = (name: string, from: string): string | null => {
    const inference = fromTable ? undefined : report.inferences[name];
    const chosen = fromTable ? undefined : project.settings.types?.[name];
    switch (kinds.get(name)) {
      case 'number': {
        const decimal = chosen?.comma === 'decimal' || (!chosen && /decimals\.$/.test(inference?.reason ?? ''));
        const unit = chosen?.unit ?? (chosen ? undefined : /once the “(.+?)” is left out/.exec(inference?.reason ?? '')?.[1]);
        return `${use('to_number')}(${from}${decimal ? ', decimal_comma=True' : ''}${unit ? `, unit=${py(unit)}` : ''})`;
      }
      case 'date': {
        const monthFirst = chosen?.dateOrder === 'mdy' || (!chosen && /month first/.test(inference?.reason ?? ''));
        return `${use('to_date')}(${from}${monthFirst ? ', day_first=False' : ''})`;
      }
      case 'boolean':
        return `${use('to_boolean')}(${from})`;
      default:
        return null;
    }
  };

  const load = loading(project, report, original, fromTable);
  const conversions = () =>
    [...kinds.keys()].flatMap((name) => {
      const code = convert(name, `df[${py(name)}]`);
      return code ? [`df[${py(name)}] = ${code}`] : [];
    });
  let typed = conversions();
  const unfit = original.filter(({ name }) => (report.inferences[name]?.confidence ?? 1) < 1).map((c) => c.name);

  const cleaning = applied.flatMap((op, i): NotebookCell[] => [
    { type: 'markdown', text: `### Step ${i + 1}. ${plain(describeOperation(op))}` },
    { type: 'code', text: operation(op, kinds, use, origins) },
  ]);

  // An exported table already holds the result of every step.
  if (fromTable) typed = conversions();

  const tests = project.investigations.flatMap((investigation) =>
    investigation.entries.flatMap((entry): NotebookCell[] => {
      if (entry.type !== 'test') return [];
      const request = analysisSchema.safeParse(entry.finding.method.parameters);
      const columnsLeft = entry.finding.variables.every((name) => kinds.has(name));
      if (!request.success || !columnsLeft) return [];
      return [
        { type: 'markdown', text: `### ${plain(investigation.question)}\n\n${methods[request.data.method].name}: ${plain(entry.finding.title)}.${entry.finding.scope.part ? ' DataDetective used only part of the rows here, chosen by its own random split. This cell uses all rows, so its result differs.' : ''}` },
        { type: 'code', text: testCode(request.data, entry.finding, kinds) },
      ];
    }),
  );
  const charts = project.charts.flatMap(({ spec }): NotebookCell[] => {
    const code = chartCode(spec, kinds);
    return code ? [{ type: 'code', text: code, draws: true }] : [];
  });

  return [
    {
      type: 'markdown',
      text: `# ${plain(project.name)}\n\n${project.objective.trim() ? `${plain(project.objective)}\n\n` : ''}Written by DataDetective ${appVersion} on ${new Date(generatedAt).toISOString().slice(0, 10)}. It repeats the reading, cleaning and tests of the project in Python, so that you can check them and continue.\n\n**Before you run it:** put \`${line(fromTable ? `${project.name}-cleaned.csv` : project.source.fileName).replaceAll('`', '')}\` in the same folder as this notebook.${fromTable ? ' Save it in DataDetective under Clean, with "Export current data as CSV"' : ''} It needs the packages ${[...new Set(['numpy', 'pandas', 'scipy', 'statsmodels', ...(charts.length ? ['matplotlib'] : []), ...(report.format === 'xlsx' ? ['openpyxl'] : []), ...(report.format === 'parquet' ? ['pyarrow'] : [])])].join(', ')}.${project.origin ? `\n\nSource of the data: ${plain(project.origin)}` : ''}`,
    },
    { type: 'code', text: ['import numpy as np', 'import pandas as pd', 'from scipy import stats', ...(charts.length ? ['import matplotlib.pyplot as plt'] : []), ...(fromTable ? [] : [`\nMISSING = ${list(project.settings.missingTokens ?? defaultMissingTokens)}`])].join('\n') },
    ...(used.size ? [{ type: 'code' as const, text: (Object.keys(helpers) as Helper[]).filter((h) => used.has(h)).map((h) => helpers[h]).join('\n\n\n') }] : []),
    { type: 'markdown', text: `## Read the file\n\nEverything is read as text first, and then given the type it has in DataDetective.${unfit.length ? ` Some values of ${plain(unfit.join(', '))} do not fit the type. Here they become missing. DataDetective lists them apart from missing values, so steps that fill or remove missing values can differ for them.` : ''}` },
    { type: 'code', text: load },
    ...(typed.length ? [{ type: 'code' as const, text: `${cleaning.some((cell) => cell.text.includes('raw.loc')) ? 'raw = df.copy()\n' : ''}${typed.join('\n')}` }] : []),
    { type: 'code', text: 'print(f"{len(df):,} rows, {df.shape[1]} columns")\ndf.head()' },
    ...(fromTable ? [] : [{ type: 'markdown' as const, text: `## Clean\n\n${applied.length ? 'The same steps, in the same order.' : 'No changes were made to the data.'}` }, ...cleaning]),
    { type: 'markdown', text: '## Overview' },
    { type: 'code', text: 'df.describe(include="all").T' },
    ...(tests.length ? [{ type: 'markdown' as const, text: '## Tests' }, ...tests] : []),
    ...(charts.length ? [{ type: 'markdown' as const, text: '## Charts' }, ...charts] : []),
  ];
}

function loading(project: Project, report: ImportReport, original: { name: string }[], fromTable: boolean): string {
  const file = py(fromTable ? `${project.name}-cleaned.csv` : project.source.fileName);
  const names = list(original.map((c) => c.name));
  const tidy = `df = df.where(~df.apply(lambda c: c.astype("string").str.strip().isin(MISSING + [""]).fillna(True).astype(bool)))`;
  if (fromTable) return `df = pd.read_csv(${file})`;
  if (report.format === 'xlsx') {
    return `df = pd.read_excel(${file}, sheet_name=${py(report.sheet ?? '')}, header=None, dtype=object)${report.skip ? `.iloc[${report.skip}:]` : ''}.dropna(how="all")\n${report.header ? 'df = df.iloc[1:].reset_index(drop=True)\n' : 'df = df.reset_index(drop=True)\n'}df.columns = ${names}\ndf = df.map(lambda v: np.nan if pd.isna(v) else str(v)).astype("object")\n${tidy}`;
  }
  if (report.format === 'parquet') return `df = pd.read_parquet(${file})[${names}]\ndf = df.map(lambda v: np.nan if pd.isna(v) else str(v)).astype("object")\n${tidy}`;
  if (report.format === 'json') {
    return `import json

with open(${file}, encoding=${py(encoding(report))}) as source:
    text = source.read()
try:
    records = json.loads(text)
except json.JSONDecodeError:
    records = [json.loads(row) for row in text.splitlines() if row.strip()]
if isinstance(records, dict):
    tables = [v for v in records.values() if isinstance(v, list) and any(isinstance(x, dict) for x in v)]
    records = tables[0] if tables else pd.DataFrame(records).to_dict("records")
df = pd.json_normalize(records, max_level=1)[${names}]
df = df.map(lambda v: np.nan if v is None or v is pd.NA or v != v else str(v)).astype("object")
${tidy}`;
  }
  const options = [`sep=${py(report.delimiter ?? ',')}`, `encoding=${py(encoding(report))}`, 'dtype=str', 'keep_default_na=False', `names=${names}`, report.header ? 'header=0' : 'header=None'];
  if (report.skip) options.push(`skiprows=${report.skip}`);
  // Rows with too many cells lose the extra ones, as they did in the app.
  if (report.malformedCount) options.push('index_col=False', 'engine="python"', `on_bad_lines=lambda cells: cells[:${original.length}]`);
  return `df = pd.read_csv(\n    ${file},\n    ${options.join(',\n    ')},\n).astype("object")\n${tidy}`;
}
const encoding = (report: ImportReport) => (!report.encoding || /^utf-?8$/i.test(report.encoding) ? 'utf-8-sig' : report.encoding);

function condition({ column, operator, value }: Filter, kinds: Map<string, ColumnKind>): string {
  const c = `df[${py(column)}]`;
  const kind = kinds.get(column);
  if (operator === 'missing') return `${c}.isna()`;
  if (operator === 'present') return `${c}.notna()`;
  if (operator === 'contains') return `${c}.str.lower().str.contains(${py(value.toLowerCase())}, regex=False, na=False)`;
  const target = kind === 'number' ? py(Number(value.replaceAll(',', ''))) : kind === 'date' ? `pd.Timestamp(${py(value.trim())})` : kind === 'boolean' ? py(value === 'true') : py(value);
  if (operator === 'not-equals') return `(${c}.notna() & (${c} != ${target}))`;
  return `(${c} ${{ equals: '==', less: '<', greater: '>' }[operator]} ${target})`;
}

/** One cleaning step. Keeps "kinds" up to date for the steps that follow. */
function operation(op: Operation, kinds: Map<string, ColumnKind>, use: (name: Helper) => string, origins: Map<string, string>): string {
  /** The text of a column as it stood in the file, for the rows that are left. */
  const written = (name: string) => `raw.loc[df.index, ${py(origins.get(name) ?? name)}]`;
  const texts = (name: string) => (['number', 'date', 'boolean'].includes(kinds.get(name) ?? '') && origins.has(name) ? written(name) : `df[${py(name)}]`);
  const c = 'column' in op ? `df[${py(op.column)}]` : '';
  const set = (code: string) => `${c} = ${code}`;
  switch (op.type) {
    case 'drop-missing-rows':
      return `df = df.dropna(subset=${list(op.columns)})`;
    case 'fill-missing':
      return set({ mean: `${c}.fillna(${c}.mean())`, median: `${c}.fillna(${c}.median())`, mode: op.method === 'mode' ? `${c}.fillna(${use('most_frequent')}(${c}))` : '', forward: `${c}.ffill()`, backward: `${c}.bfill()` }[op.method]);
    case 'fill-constant': {
      const kind = kinds.get(op.column);
      const value = kind === 'number' ? py(Number(op.value.replaceAll(',', ''))) : kind === 'date' ? `pd.Timestamp(${py(op.value)})` : kind === 'boolean' ? py(/^(true|yes|y|t)$/i.test(op.value.trim())) : py(op.value);
      return set(`${c}.fillna(${value})`);
    }
    case 'mark-missing':
      return set(`${c}.mask(${use('as_text')}(${c}).isin(${list(op.values)}))`);
    case 'clear-unreadable':
      origins.delete(op.column);
      return `# Nothing to do: values that do not fit the type became missing when the file was read.`;
    case 'drop-labelled-rows':
      return `df = df[~${texts(op.column)}.isin(${list(op.labels)})]`;
    case 'order-labels':
      return `# From lowest to highest: ${line(op.labels.join(' < '))}. The tests below use this order.`;
    case 'split-choices':
      return `answers = ${c}.map(lambda v: {part.strip() for part in v.split(${py(op.separator)})}, na_action="ignore")\nfor option in ${list([...new Set(op.options)])}:\n    df[${py(`${op.column}: `)} + option] = answers.map(lambda found: option in found, na_action="ignore").astype("object")${op.options.map((option) => (kinds.set(`${op.column}: ${option}`, 'boolean'), '')).join('')}`;
    case 'extract-number': {
      const number = kinds.get(op.column) === 'number';
      const from = texts(op.column);
      kinds.set(op.column, 'number');
      if (op.loose) {
        use('to_number');
        const read = `${use('loose_number')}(${from}${op.comma === 'decimal' ? ', decimal_comma=True' : ''})`;
        return set(number ? `${c}.fillna(${read})` : read);
      }
      return `parts = ${c}.astype("string").str.strip().str.extract(r"^([+-]?)\\s?[$€£¥]?\\s?([+-]?[\\d.,]*\\d)\\s?(?:%|[$€£¥]|[A-Za-z°µ²³/]{1,6})?$")\n${set(`${use('to_number')}(parts[0] + parts[1]${op.comma === 'decimal' ? ', decimal_comma=True' : ''})`)}`;
    }
    case 'trim-whitespace':
      return `for name in ${list(op.columns)}:\n    text = df[name].str.strip().str.replace(r"\\s+", " ", regex=True)\n    df[name] = text.mask(text == "")`;
    case 'merge-labels':
      return `${set(`${c}.replace({${op.mapping.map(({ from, to }) => `${py(from)}: ${py(to)}`).join(', ')}})`)}${op.mapping.some((m) => m.to === '') ? `\n${set(`${c}.mask(${c} == "")`)}` : ''}`;
    case 'drop-duplicates':
      return 'df = df.drop_duplicates()';
    case 'convert-type': {
      const text = `${use('as_text')}(${c})`;
      kinds.set(op.column, op.to.kind);
      if (op.to.kind === 'number') return set(`${use('to_number')}(${text}${op.to.comma === 'decimal' ? ', decimal_comma=True' : ''})`);
      if (op.to.kind === 'date') return set(`${use('to_date')}(${text}${op.to.dateOrder === 'mdy' ? ', day_first=False' : ''})`);
      return set(op.to.kind === 'boolean' ? `${use('to_boolean')}(${text})` : text);
    }
    case 'cap-outliers':
      return `q1, q3 = ${c}.quantile([0.25, 0.75])\n${set(`${c}.clip(q1 - ${op.multiplier} * (q3 - q1), q3 + ${op.multiplier} * (q3 - q1))`)}`;
    case 'scale':
      return set({ standard: `(${c} - ${c}.mean()) / ${c}.std()`, 'min-max': `(${c} - ${c}.min()) / (${c}.max() - ${c}.min())`, robust: `(${c} - ${c}.median()) / (${c}.quantile(0.75) - ${c}.quantile(0.25))` }[op.method]);
    case 'transform':
      return set(`np.${op.method}(${c})`);
    case 'drop-columns':
      op.columns.forEach((name) => kinds.delete(name));
      return `df = df.drop(columns=${list(op.columns)})`;
    case 'filter-rows':
      return `df = df[${op.filters.map((f) => condition(f, kinds)).join(' & ')}]`;
    case 'rename-column': {
      // Rebuilt so that the order of the columns stays as it is.
      const entries = [...kinds].map(([name, kind]) => [name === op.column ? op.to : name, kind] as const);
      kinds.clear();
      entries.forEach(([name, kind]) => kinds.set(name, kind));
      const origin = origins.get(op.column);
      origins.delete(op.column);
      if (origin !== undefined) origins.set(op.to, origin);
      return `df = df.rename(columns={${py(op.column)}: ${py(op.to)}})`;
    }
    case 'add-column': {
      const { from } = op;
      const source = `df[${py(from.column)}]`;
      const target = `df[${py(op.name)}]`;
      kinds.set(op.name, from.kind === 'ranges' || (from.kind === 'date-part' && (from.part === 'month' || from.part === 'weekday')) ? 'category' : 'number');
      if (from.kind === 'date-part') return `${target} = ${source}.dt.${{ year: 'year', quarter: 'quarter', month: 'month_name()', weekday: 'day_name()', day: 'day', hour: 'hour' }[from.part]}`;
      if (from.kind === 'combine') return `# Dividing by zero has no answer, so the cell is empty.\n${target} = (${source} ${{ plus: '+', minus: '-', times: '*', divided: '/' }[from.by]} df[${py(from.with)}]).replace([np.inf, -np.inf], np.nan)`;
      if (from.kind === 'score') {
        const items = [...new Set([from.column, ...from.with])];
        const read = from.levels ? `df[items].apply(lambda c: c.map({${from.levels.map((label, i) => `${py(label)}: ${i + 1}`).join(', ')}})).astype(float)` : 'df[items].astype(float).replace([np.inf, -np.inf], np.nan)';
        const turned = items.filter((name) => from.reversed.includes(name));
        return `items = ${list(items)}\nscores = ${read}\n${turned.length ? `for name in ${list(turned)}:\n    scores[name] = ${py(from.levels ? from.levels.length + 1 : from.low + from.high)} - scores[name]\n` : ''}${target} = scores.${from.method}(axis=1, skipna=False)`;
      }
      if (from.kind === 'text-size') return `${target} = ${source}.${from.unit === 'characters' ? 'str.len()' : 'str.count(r"\\S+")'}`;
      const cuts = [...new Set(from.cuts)].sort((a, b) => a - b);
      const labels = [`below ${cuts[0]!}`, ...cuts.slice(1).map((cut, i) => `${cuts[i]!} to below ${cut}`), `${cuts.at(-1)!} or more`];
      return `${target} = pd.cut(${source}, [-np.inf, ${cuts.map(py).join(', ')}, np.inf], right=False, labels=${list(labels)}).astype("object")`;
    }
  }
}

function testCode(a: Analysis, finding: Finding, kinds: Map<string, ColumnKind>): string {
  const y = py(a.outcome);
  const x = py(a.others[0] ?? '');
  const columns = list([a.outcome, ...a.others]);
  const lines = [`data = df[${columns}].copy()`];
  if (a.gaps) lines.push(`# Only whether this column is empty matters here, not what it holds.\ndata[${py(a.gaps)}] = np.where(data[${py(a.gaps)}].isna(), "missing", "present")`);
  for (const [name, order] of Object.entries(a.orders)) lines.push(`# Answers count by their position in this order.\ndata[${py(name)}] = data[${py(name)}].map({${order.map((label, i) => `${py(label)}: ${i + 1}`).join(', ')}})`);
  lines.push('data = data.replace([np.inf, -np.inf], np.nan).dropna()');
  const groups = `groups = sorted([g[${y}].to_numpy() for _, g in data.groupby(${x})], key=len, reverse=True)`;
  const statsmodels = (from: string, name: string) => lines.unshift(`from ${from} import ${name}\n`);
  const measures = (names: string[]) => `W = data[${list(names)}].astype(float).to_numpy()`;
  const success = (data: string) => {
    const boolean = kinds.get(a.outcome) === 'boolean' && a.gaps !== a.outcome;
    return a.success === null ? null : `(${data} == ${boolean ? py(a.success === 'true') : py(a.success)})`;
  };
  let result: string | null = 'result.pvalue';
  switch (a.method) {
    case 'one-sample-t':
      lines.push(`result = stats.ttest_1samp(data[${y}], ${py(a.reference)})`);
      break;
    case 'paired-t':
      lines.push(`result = stats.ttest_rel(data[${y}], data[${x}])`);
      break;
    case 'wilcoxon':
      lines.push(`result = stats.wilcoxon(data[${y}], data[${x}])`);
      break;
    case 'welch-t':
      lines.push(groups, 'result = stats.ttest_ind(*groups, equal_var=False)');
      break;
    case 'mann-whitney':
      lines.push(groups, `exact = max(map(len, groups)) <= 20 and not data[${y}].duplicated().any()`, 'result = stats.mannwhitneyu(*groups, method="exact" if exact else "asymptotic")');
      break;
    case 'anova':
      lines.push(groups, 'result = stats.f_oneway(*groups)', '# Which pairs differ. The groups are numbered from the largest to the smallest.', 'print(stats.tukey_hsd(*groups))');
      break;
    case 'welch-anova':
      statsmodels('statsmodels.stats.oneway', 'anova_oneway');
      lines.push(groups, 'result = anova_oneway(groups, use_var="unequal")', '# Which pairs differ. The groups are numbered from the largest to the smallest.', 'print(stats.tukey_hsd(*groups, equal_var=False))');
      break;
    case 'kruskal-wallis':
      lines.push(groups, 'result = stats.kruskal(*groups)');
      break;
    case 'brown-forsythe':
      lines.push(groups, 'result = stats.levene(*groups, center="median")');
      break;
    case 'normality':
      lines.push(`result = stats.normaltest(data[${y}])`);
      break;
    case 'pearson':
    case 'spearman':
    case 'kendall':
      lines.push(`result = stats.${{ pearson: 'pearsonr', spearman: 'spearmanr', kendall: 'kendalltau' }[a.method]}(data[${x}], data[${y}])`);
      break;
    case 'chi-square':
      lines.push(`table = pd.crosstab(data[${x}], data[${y}])\nresult = stats.chi2_contingency(table, correction=False)`);
      break;
    case 'fisher-exact':
      lines.push(`table = pd.crosstab(data[${x}], data[${y}])\nresult = stats.fisher_exact(table)`);
      break;
    case 'one-proportion': {
      lines.push(`result = stats.binomtest(int(${success(`data[${y}]`) ?? `(data[${y}] == data[${y}].iloc[0])`}.sum()), len(data), ${py(a.reference)})`);
      break;
    }
    case 'two-proportions':
      statsmodels('statsmodels.stats.proportion', 'proportions_ztest');
      lines.push(`table = pd.crosstab(data[${x}], data[${y}])\nstatistic, p = proportions_ztest(table.iloc[:, 0], table.sum(axis=1))`);
      result = 'p';
      break;
    case 'regression': {
      lines.unshift('import statsmodels.api as sm\n');
      const numbers = a.others.filter((name) => kinds.get(name) === 'number' && name !== a.gaps);
      lines.push(`X = data[${list(a.others)}].copy()`);
      if (a.curved) lines.push(`for name in ${list(numbers)}:\n    X[name + " squared"] = (X[name] - X[name].mean()) ** 2`);
      const dates = a.others.filter((name) => kinds.get(name) === 'date');
      if (dates.length) lines.push(`for name in ${list(dates)}:\n    X[name] = (X[name] - X[name].min()).dt.total_seconds() / 86400`);
      lines.push('X = sm.add_constant(pd.get_dummies(X, drop_first=True).astype(float))', `result = sm.OLS(data[${y}].astype(float), X).fit()`, 'print(result.summary())');
      result = 'result.f_pvalue';
      break;
    }
    case 'two-way-anova':
      lines.unshift('import statsmodels.formula.api as smf\nfrom statsmodels.stats.anova import anova_lm\n');
      lines.push(`d = pd.DataFrame({"y": data[${y}].astype(float), "a": data[${x}].astype(str), "b": data[${py(a.others[1] ?? '')}].astype(str)})`, 'result = anova_lm(smf.ols("y ~ C(a) * C(b)", d).fit(), typ=2)');
      result = 'result.loc["C(a):C(b)", "PR(>F)"]';
      break;
    case 'ancova': {
      lines.unshift('import statsmodels.api as sm\n');
      const held = list(a.others.slice(1));
      const dates = a.others.slice(1).filter((name) => kinds.get(name) === 'date' && name !== a.gaps);
      lines.push(`H = data[${held}].copy()`);
      if (dates.length) lines.push(`for name in ${list(dates)}:\n    H[name] = (H[name] - H[name].min()).dt.total_seconds() / 86400`);
      lines.push(
        'H = sm.add_constant(pd.get_dummies(H, drop_first=True).astype(float))',
        `G = pd.get_dummies(data[${x}].astype(str), prefix="group", drop_first=True).astype(float)`,
        `full = sm.OLS(data[${y}].astype(float), pd.concat([H, G], axis=1)).fit()`,
        `result = full.compare_f_test(sm.OLS(data[${y}].astype(float), H).fit())`,
        'print(full.summary())',
      );
      result = 'result[1]';
      break;
    }
    case 'repeated-anova':
    case 'mixed-anova': {
      const mixed = a.method === 'mixed-anova';
      lines.push(measures([a.outcome, ...a.others.slice(mixed ? 1 : 0)]), mixed ? `group = data[${x}].astype(str).to_numpy()` : 'group = np.zeros(len(W))');
      lines.push(
        '# Each subject is compared with itself, so its own average is taken out first.',
        'n, k = W.shape',
        'names = np.unique(group)',
        'own = W - W.mean(axis=1, keepdims=True)',
        'overall = own.mean(axis=0)',
        'course = np.array([own[group == g].mean(axis=0) for g in group])',
        'error = own - course',
        'df_error = (n - len(names)) * (k - 1)',
        "# Greenhouse and Geisser's correction for measurements that do not vary equally.",
        'S = error.T @ error / (n - len(names))',
        'S = S - S.mean(axis=0) - S.mean(axis=1, keepdims=True) + S.mean()',
        'epsilon = min(1, np.trace(S) ** 2 / ((k - 1) * (S ** 2).sum()))',
        mixed ? 'effect, df_effect = ((course - overall) ** 2).sum(), (len(names) - 1) * (k - 1)' : 'effect, df_effect = n * (overall ** 2).sum(), k - 1',
        'result = (effect / df_effect) / ((error ** 2).sum() / df_error)',
      );
      result = 'stats.f.sf(result, df_effect * epsilon, df_error * epsilon)';
      break;
    }
    case 'friedman':
      lines.push(measures([a.outcome, ...a.others]), 'result = stats.friedmanchisquare(*W.T)');
      break;
    case 'mcnemar':
      statsmodels('statsmodels.stats.contingency_tables', 'mcnemar');
      lines.push(`answers = sorted(set(data[${y}]) | set(data[${x}]))`, `table = pd.crosstab(data[${y}], data[${x}]).reindex(index=answers, columns=answers, fill_value=0)`, 'result = mcnemar(table, exact=True)');
      break;
    case 'reliability':
      lines.push(measures([a.outcome, ...a.others]), 'k = W.shape[1]', 'result = k / (k - 1) * (1 - W.var(axis=0, ddof=1).sum() / W.sum(axis=1).var(ddof=1))');
      result = null;
      break;
    case 'logistic': {
      lines.unshift('import statsmodels.api as sm\n');
      const kept = a.others.filter((name) => name !== a.gaps);
      lines.push(`X = data[${list(a.others)}].copy()`);
      const numbers = kept.filter((name) => kinds.get(name) === 'number');
      if (a.curved && numbers.length) lines.push(`for name in ${list(numbers)}:\n    X[name + " squared"] = (X[name] - X[name].mean()) ** 2`);
      const dates = kept.filter((name) => kinds.get(name) === 'date');
      if (dates.length) lines.push(`for name in ${list(dates)}:\n    X[name] = (X[name] - X[name].min()).dt.total_seconds() / 86400`);
      lines.push('X = sm.add_constant(pd.get_dummies(X, drop_first=True).astype(float))', `y = ${success(`data[${y}]`) ?? `(data[${y}] == sorted(data[${y}].unique())[-1])`}.astype(float)`, 'result = sm.Logit(y, X).fit(disp=0)', 'print(result.summary())', 'print("Odds ratios:", np.exp(result.params), sep="\\n")');
      result = 'result.llr_pvalue';
      break;
    }
  }
  if (!['regression', 'logistic', 'two-proportions'].includes(a.method)) lines.push('print(result)');
  return `${lines.join('\n')}\n${result === null ? '' : `print("p =", ${result})\n`}# DataDetective reported p = ${finding.test ? py(Number(finding.test.p.toPrecision(6))) : 'none'}, ${line(finding.effect?.name ?? 'effect')} = ${finding.effect ? py(Number(finding.effect.value.toPrecision(6))) : 'none'}.`;
}

/** The common chart types. The others are left out rather than approximated. */
function chartCode(spec: ChartSpec, kinds: Map<string, ColumnKind>): string | null {
  const names = [spec.x, ...(spec.y === null ? [] : [spec.y])];
  if (!names.every((n) => kinds.has(n)) || spec.color !== null) return null;
  const [x, y] = [py(spec.x), spec.y === null ? null : py(spec.y)];
  const data = spec.filters?.length ? `data = df[${spec.filters.map((f) => condition(f, kinds)).join(' & ')}]` : 'data = df';
  const finish = `ax.set(xlabel=${x}, ylabel=${spec.type === 'histogram' || y === null || spec.measure === 'count' ? '"rows"' : y})\nplt.tight_layout()\nplt.show()`;
  const begin = `${data}\nfig, ax = plt.subplots(figsize=(8, 4.5))`;
  if (spec.type === 'histogram' && kinds.get(spec.x) === 'number') return `${begin}\nax.hist(data[${x}].dropna(), bins=${spec.bins ?? 30})\n${finish}`;
  if (spec.type === 'scatter' && y !== null) return `${begin}\nax.scatter(data[${x}], data[${y}], s=12, alpha=0.6)\n${finish}`;
  if (spec.type === 'box' && y !== null) return `${begin}\nparts = {k: v.dropna() for k, v in data.groupby(${x})[${y}]}\nax.boxplot(list(parts.values()))\nax.set_xticklabels([str(k) for k in parts])\n${finish}`;
  if (spec.type === 'bar' && spec.measure !== 'missing') return `${begin}\nfigures = data.groupby(${x})${spec.measure === 'count' || y === null ? '.size()' : `[${y}].${spec.measure}()`}.sort_values(ascending=False).head(30)\nax.bar(figures.index.astype(str), figures)\nax.tick_params(axis="x", rotation=45)\n${finish}`;
  return null;
}

/** The file format of Jupyter, version 4.5. Nothing is run here, so cells have no output. */
export function notebookFile(cells: NotebookCell[]): string {
  return `${JSON.stringify(
    {
      cells: cells.map(({ type, text }, i) => ({
        id: `cell-${i + 1}`,
        cell_type: type,
        metadata: {},
        source: text.split(/(?<=\n)/),
        ...(type === 'code' ? { execution_count: null, outputs: [] } : {}),
      })),
      metadata: { kernelspec: { display_name: 'Python 3', language: 'python', name: 'python3' }, language_info: { name: 'python' } },
      nbformat: 4,
      nbformat_minor: 5,
    },
    null,
    1,
  )}\n`;
}

import type { Finding } from '@/core/finding';
import { analysisSchema, type AnalysisMethod } from '@/core/investigation';
import { formatDate } from '@/data/column';
import { quote } from '@/data/export';
import { describeOperation } from '@/operations/apply';
import type { Totals } from '@/operations/preview';
import { methods } from '@/stats/methods';
import type { Project } from '@/storage/projects';
import { inLevels, type ColumnProfile } from './profile';

const symbols: Partial<Record<AnalysisMethod, string>> = {
  'one-sample-t': 't', 'paired-t': 't', 'welch-t': 't', 'mann-whitney': 'U', wilcoxon: 'W', anova: 'F', 'welch-anova': 'F', 'brown-forsythe': 'F', 'kruskal-wallis': 'H',
  'chi-square': 'χ²', 'two-proportions': 'z', regression: 'F', normality: 'K²',
  'two-way-anova': 'F', ancova: 'F', 'repeated-anova': 'F', 'mixed-anova': 'F', friedman: 'χ²', logistic: 'χ²',
};
/** Quantities that cannot exceed 1 are written without a zero before the point, as APA style asks. */
const bounded = new Set(['Eta squared', 'Epsilon squared', "Cramér's V (bias-corrected)", "Pearson's r", "Spearman's ρ", "Kendall's τ-b", 'R²', 'Rank-biserial correlation', 'Matched rank-biserial correlation', 'Partial eta squared', "Kendall's W", "Cronbach's alpha", "McFadden's R²", 'Change in the share']);

const minus = (text: string) => text.replace(/^-/, '−');
const fixed = (value: number, digits = 2) => minus(Math.abs(value) >= 1e6 || (value !== 0 && Math.abs(value) < 0.005) ? String(Number(value.toPrecision(2))) : value.toFixed(digits));
const point = (value: number, within: boolean) => (within ? fixed(value).replace(/^(−?)0\./, '$1.') : fixed(value));
export const apaP = (p: number) => (p < 0.001 ? 'p < .001' : `p = ${p.toFixed(3).replace(/^0/, '')}`);
const df = (value: number) => (Number.isInteger(value) ? String(value) : value.toFixed(1));

/** The figures of a test in the order used in papers, such as "t(35.2) = 2.31, p = .027, g = 0.68, 95% CI [0.08, 1.28]". */
export function apaStatistics(finding: Finding): string {
  const method = finding.method.id as AnalysisMethod;
  const { test, effect, scope } = finding;
  const symbol = symbols[method];
  const within = effect ? bounded.has(effect.name) : false;
  const confidence = Number(finding.method.parameters['confidence'] ?? 0.95);
  const size = scope.rowsUsed;
  const degrees = test?.df?.length ? `(${test.df.map(df).join(', ')}${method === 'chi-square' ? `, N = ${size}` : ''})` : '';
  return [
    test && symbol && `${symbol}${degrees} = ${fixed(test.statistic)}`,
    test && apaP(test.p),
    effect && `${effect.name} = ${point(effect.value, within)}`,
    effect?.interval && `${Number((100 * confidence).toFixed(1))}% CI [${point(effect.interval[0], within)}, ${point(effect.interval[1], within)}]`,
  ].filter(Boolean).join(', ');
}

export interface Passage {
  id: string;
  title: string;
  text: string;
  /** Set when the sentence describes data that has changed since. */
  outdated?: boolean;
}

const n = (value: number) => value.toLocaleString('en');
const and = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const end = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`);
const lower = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;

/** Paragraphs for a methods and results chapter. Every figure comes from a stored calculation. */
export function writeUp({ project, totals, version, appVersion }: { project: Project; totals: { original: Totals; current: Totals }; version: string; appVersion: string }): Passage[] {
  const applied = project.history.slice(0, project.applied);
  const tests = project.investigations.flatMap((i) => i.entries.flatMap((entry) => (entry.type === 'test' ? [{ entry, question: i.question }] : [])));
  const { original, current } = totals;
  const used = [...new Set(tests.map((t) => t.entry.finding.method.id as AnalysisMethod))];
  const levels = [...new Set(tests.map((t) => Number(t.entry.finding.method.parameters['confidence'] ?? 0.95)))];
  const items = project.media && { images: 'images', signals: 'signals', texts: 'texts' }[project.media.kind];
  return [
    {
      id: 'data',
      title: 'Data',
      text: [
        items ? `The dataset holds ${n(original.rows)} ${items}, each described by ${n(original.columns)} columns.` : `The dataset holds ${n(original.rows)} rows and ${n(original.columns)} columns.`,
        original.missing ? `${((100 * original.missing) / original.cells).toFixed(1)}% of the cells were empty.` : 'No cell was empty.',
        applied.length ? `The data was prepared in ${applied.length === 1 ? 'one step' : `${applied.length} steps`}: ${applied.map((op) => lower(describeOperation(op))).join('; ')}. This left ${n(current.rows)} rows and ${n(current.columns)} columns.` : 'The data was analysed as it was.',
        project.holdout ? `Before testing, ${Math.round(100 * project.holdout.share)}% of the rows were chosen at random (seed ${project.holdout.seed}) and set aside to check the results.` : '',
      ].filter(Boolean).join(' '),
    },
    ...(used.length
      ? [
          {
            id: 'methods',
            title: 'Methods',
            text: `The analysis used ${and(used.map((id) => (/^[A-Z][a-z]+('s|-[A-Z])|^Pearson|^Spearman|^Kendall|^D'/.test(methods[id].name) ? methods[id].name : lower(methods[id].name))))}. Tests were two-sided where a direction applies, and intervals cover ${and(levels.map((l) => `${Number((100 * l).toFixed(1))}%`))}.${tests.length > 1 ? ` ${tests.length} tests were run, and their p-values are not corrected for this number.` : ''} Calculations were made with DataDetective ${appVersion}.`,
          },
        ]
      : []),
    ...tests.map(({ entry, question }): Passage => {
      const { finding, interpretation } = entry;
      const { scope } = finding;
      const request = analysisSchema.safeParse(finding.method.parameters);
      const name = methods[finding.method.id as AnalysisMethod].name;
      const left = scope.excludedMissing ? `, after leaving out ${n(scope.excludedMissing)} with missing values` : '';
      const part = scope.part === 'confirm' ? ' These rows had been set aside before the exploration.' : '';
      return {
        id: entry.id,
        title: question,
        text: `${name} on ${n(scope.rowsUsed)} rows${left}: ${apaStatistics(finding)}. ${end(interpretation)}${part}${request.success && request.data.method === 'regression' ? ' The coefficients are in the table of the test.' : ''}`,
        outdated: finding.datasetVersion !== version,
      };
    }),
    { id: 'software', title: 'Software', text: `Analyses were carried out with DataDetective (version ${appVersion}), an open-source tool that runs in the browser. The file analysed has the SHA-256 fingerprint ${project.source.sha256}.` },
  ];
}

export interface DictionaryRow {
  name: string;
  type: string;
  description: string;
  values: string;
  missing: number;
}
const short = (value: number) => String(Number(value.toPrecision(5)));

export function dataDictionary(profiles: ColumnProfile[], descriptions: Record<string, string>): DictionaryRow[] {
  return profiles.map((p) => ({
    name: p.name,
    type: p.kind === 'boolean' ? 'yes/no' : p.kind,
    description: Object.hasOwn(descriptions, p.name) ? descriptions[p.name]! : '',
    values: p.numeric?.count
      ? `${short(p.numeric.min)} to ${short(p.numeric.max)}`
      : p.dates
        ? `${formatDate(p.dates.min)} to ${formatDate(p.dates.max)}`
        : p.top?.length && p.kind !== 'text'
          ? `${inLevels(p).slice(0, 6).map((t) => t.value).join(', ')}${p.distinct > 6 ? ` and ${n(p.distinct - 6)} more` : ''}`
          : `${n(p.distinct)} different texts`,
    missing: p.missing,
  }));
}

export const dictionaryCsv = (rows: DictionaryRow[]) =>
  `${[['column', 'type', 'description', 'values', 'missing'], ...rows.map((r) => [r.name, r.type, r.description, r.values, String(r.missing)])].map((cells) => cells.map(quote).join(',')).join('\r\n')}\r\n`;

import type { ColumnKind } from '@/core/project';
import { operatorLabels, type Filter } from '@/data/view';
import { figureMeasures, type FigureMeasure } from './figure';
import type { ColumnProfile } from './profile';

/** Everything a question can lead to. Nothing outside this list is ever run. */
export const askOperations = {
  figure: { label: 'Calculate a figure', column: 'number', other: 'group' },
  compare: { label: 'Compare groups', column: 'number', other: 'group' },
  distribution: { label: 'Show how values are spread', column: 'any', other: null },
  relation: { label: 'Relate two columns', column: 'any', other: 'any' },
  related: { label: 'Find what goes with a column', column: 'any', other: null },
  trend: { label: 'Follow over time', column: 'number', other: 'date' },
  unusual: { label: 'Find unusual values', column: 'any', other: null },
  missing: { label: 'Find missing values', column: 'any', other: null },
  duplicates: { label: 'Find repeated rows', column: null, other: null },
  quality: { label: 'Check the data quality', column: null, other: null },
  predict: { label: 'Predict a column', column: 'any', other: null },
  model: { label: 'Explain how the last model did', column: null, other: null },
} as const satisfies Record<string, { label: string; column: Accepts | null; other: Accepts | null }>;
type Accepts = 'number' | 'group' | 'date' | 'any';
export type AskOperation = keyof typeof askOperations;

export interface AskPlan {
  operation: AskOperation;
  column: string | null;
  other: string | null;
  measure: FigureMeasure;
  filters: Filter[];
}

export const accepts = (what: Accepts, kind: ColumnKind) =>
  what === 'any' ? kind !== 'text' : what === 'group' ? kind === 'category' || kind === 'boolean' : what === kind;

const optional = (plan: AskPlan, side: 'column' | 'other') =>
  side === 'column'
    ? plan.operation === 'missing' || plan.operation === 'unusual' || plan.operation === 'trend' || (plan.operation === 'figure' && plan.measure === 'count')
    : plan.operation === 'figure';

/** What still has to be chosen before this can run, or null when it is complete. */
export function planProblem(plan: AskPlan, columns: { name: string; kind: ColumnKind }[]): string | null {
  const needs = askOperations[plan.operation];
  for (const side of ['column', 'other'] as const) {
    const need = needs[side];
    const name = plan[side];
    if (!need) continue;
    const words = { number: 'a column with numbers', group: 'a column with groups', date: 'a column with dates', any: 'a column' }[need];
    if (name === null) {
      if (!optional(plan, side)) return `Choose ${side === 'other' && need === 'any' ? 'a second column' : words}.`;
      continue;
    }
    const kind = columns.find((c) => c.name === name)?.kind;
    if (!kind) return `There is no column named "${name}".`;
    if (!accepts(need, kind)) return `"${name}" does not fit here. Choose ${words}.`;
  }
  if (needs.other === 'any' && plan.column === plan.other) return 'Choose two different columns.';
  return null;
}

/** The plan in words, so that a wrong reading is easy to notice. */
export function describePlan(plan: AskPlan): string {
  const { column: a, other: b, measure } = plan;
  const where = plan.filters.length ? `, for rows where ${plan.filters.map((f) => `${f.column} ${operatorLabels[f.operator]}${f.operator === 'missing' || f.operator === 'present' ? '' : ` ${f.value}`}`).join(' and ')}` : '';
  switch (plan.operation) {
    case 'figure':
      return `${figureMeasures[measure]}${measure === 'count' ? '' : ` of ${a ?? '…'}`}${b ? ` for each ${b}` : ''}${where}`;
    case 'compare':
      return `Compare ${a ?? '…'} between the groups of ${b ?? '…'}${where}`;
    case 'distribution':
      return `How the values of ${a ?? '…'} are spread`;
    case 'relation':
      return `How ${a ?? '…'} and ${b ?? '…'} go together`;
    case 'related':
      return `Which columns go with ${a ?? '…'}`;
    case 'trend':
      return `${a ?? 'Number of rows'} over ${b ?? '…'}`;
    case 'unusual':
      return a ? `Unusual values in ${a}` : 'Unusual values in every column';
    case 'missing':
      return a ? `Missing values in ${a}` : 'Missing values in every column';
    case 'duplicates':
      return 'Rows that repeat an earlier one';
    case 'quality':
      return 'Everything the quality checks found';
    case 'predict':
      return `Predict ${a ?? '…'} from the other columns`;
    case 'model':
      return 'How the last trained model did, and why';
  }
}

export interface Reading {
  /** Null when the question fits nothing on the list. */
  plan: AskPlan | null;
  /** Words with a meaning of their own that had no influence. */
  ignored: string[];
  /** Guesses that the person should check. */
  assumed: string[];
}

const simplify = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();
const singular = (word: string) => (word.length > 3 && word.endsWith('ies') ? `${word.slice(0, -3)}y` : word.length > 4 && /(ch|sh|x|ss)es$/.test(word) ? word.slice(0, -2) : word.length > 3 && word.endsWith('s') && !/(ss|us|is)$/.test(word) ? word.slice(0, -1) : word);
const split = (text: string) => simplify(text).match(/-?\d+(?:[.,]\d+)*|[\p{L}\d]+/gu) ?? [];

/** Whether two words differ by at most one typing slip. */
function slip(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let [x, y] = [a.length - 1, b.length - 1];
  while (x >= i && y >= i && a[x] === b[y]) [x, y] = [x - 1, y - 1];
  // One replaced, one extra, or two swapped letters remain.
  return (x - i <= 0 && y - i <= 0) || (x - i === 1 && y - i === 1 && a[i] === b[y] && a[x] === b[i]);
}

interface Token {
  word: string;
  column?: string;
  /** A label that belongs to a column. */
  label?: { column: string; value: string };
}

const common = new Set(
  ('a an the of in on at to for from with and or is are was were be been do does did done has have had there this that these those it its my our your me i we you they their show tell give find list see want like know can could please would should will what which who whom whose when where how why ' +
    'any all some every each many much more most less least than then as by per into out up down over under between among across about if not no only also just very really so but same other others another column columns variable variables feature features field fields value values row rows record records data dataset table file number numbers amount level levels get got make look make made').split(' '),
);

const patterns: [AskOperation, RegExp][] = [
  ['model', /\b(model|algorithm|classifier|prediction|accuracy)s?\b.*\b(poor|poorly|bad|badly|wrong|well|good|perform\w*|accurate|accuracy|explain|work\w*|trust)\b|\b(explain|why|how good|how well)\b.*\b(model|algorithm|classifier|prediction|accuracy)s?\b/],
  ['missing', /\b(missing|empty|blank|blanks|null|nulls|incomplete|gap|gaps|unknown)\b/],
  ['duplicates', /\b(duplicate|duplicates|duplicated|repeated|repeats|identical|twice|copies)\b/],
  ['unusual', /\b(outlier|outliers|unusual|anomal\w*|odd|strange|weird|extreme|extremes|suspicious|abnormal|exceptional)\b/],
  ['predict', /\b(predict|predicts|predicting|predicted|estimate|classify|train)\b/],
  ['trend', /\b(over time|over the (years|months|weeks|days)|trend|trends|evol\w*|season\w*|forecast\w*|develop\w*|(by|per|each|every) (hour|day|week|month|quarter|year)|(growing|rising|falling|increasing|decreasing|changing|grown|risen|fallen)|history)\b/],
  ['compare', /\b(compare|compares|compared|comparing|comparison|differ|differs|different|difference|differences|versus|vs)\b/],
  ['relation', /\b(correlat\w*|relat\w*|associat\w*|depend\w*|influenc\w*|affect\w*|effect|effects|impact\w*|drive|drives|driving|driver|drivers|explain|explains|factor|factors|linked|link|connected|connection|cause|causes|goes with|go with|together)\b/],
  ['distribution', /\b(distribut\w*|spread|histogram|range|shape|describe|summary|summari[sz]e|look like|varies|vary|variation)\b/],
  ['quality', /\b(quality|problem|problems|issue|issues|error|errors|clean|cleaning|wrong|mistakes?|reliable|trustworthy)\b/],
];
const measureWords: [FigureMeasure, RegExp][] = [
  ['median', /\b(median|middle)\b/],
  ['mean', /\b(average|averages|mean|typical|typically|usual|usually|on average|avg)\b/],
  ['sum', /\b(total|totals|sum|altogether|overall|combined)\b/],
  ['max', /\b(max|maximum|highest|largest|biggest|greatest|longest|oldest|latest|most expensive|top|best|fastest)\b/],
  ['min', /\b(min|minimum|lowest|smallest|least|shortest|youngest|earliest|cheapest|slowest|worst)\b/],
  ['count', /\b(how many|count|counts|number of|share|percentage|percent|proportion|frequency|how often|how common|most common|popular)\b/],
];
const comparative = /\b(higher|lower|larger|smaller|bigger|greater|better|worse|longer|shorter|faster|slower|more|less|cheaper|older|younger)\b/;

/** Reads an English question by fixed rules. No language model is involved, so it always gives the same reading. */
export function readQuestion(question: string, profiles: ColumnProfile[]): Reading {
  const tokens = locate(split(question), profiles);
  const kind = (name: string) => profiles.find((p) => p.name === name)!.kind;
  const assumed: string[] = [];
  const target = profiles.find((p) => p.roles.some((r) => r.role === 'target'));

  // Column names are taken out, so that a column called "total errors" is not read as an instruction.
  const text = tokens.map((t) => (t.column ? '§' : t.label ? '¤' : t.word)).join(' ');
  const plain = ` ${text} `;
  const named: string[] = [];
  for (const t of tokens) if (t.column && !named.includes(t.column)) named.push(t.column);
  if (!named.length && target && /\b(target|outcome)\b/.test(plain)) {
    named.push(target.name);
    assumed.push(`"${target.name}" is taken as your target.`);
  }

  // Conditions: "price above 20", or a label such as "Paris". Two labels of one column ask for a comparison.
  const filters: Filter[] = [];
  const used = new Set<number>();
  tokens.forEach((t, i) => {
    if (!t.column || !['number', 'date'].includes(kind(t.column))) return;
    const rest = tokens.slice(i + 1, i + 7).map((r) => (r.column || r.label ? '§' : r.word)).join(' ');
    const m = /^(?:is |are |was |were |of )?(above|over|more than|greater than|higher than|larger than|after|under|below|less than|lower than|smaller than|fewer than|before|equal to|equals|exactly) (-?\d[\d.,]*)/.exec(rest);
    if (!m) return;
    const operator = /above|over|more|greater|higher|larger|after/.test(m[1]!) ? 'greater' : /equal|exactly/.test(m[1]!) ? 'equals' : 'less';
    filters.push({ column: t.column, operator, value: kind(t.column) === 'date' && /^\d{4}$/.test(m[2]!) ? `${m[2]!}-${operator === 'greater' ? '12-31' : '01-01'}` : m[2]!.replace(/(\d),(\d{3})\b/g, '$1$2') });
    for (let k = 0; k <= m[0].split(' ').length; k++) used.add(i + k);
  });
  const labels = tokens.flatMap((t) => t.label ?? []);
  const byLabel = new Map<string, Set<string>>();
  for (const l of labels) byLabel.set(l.column, (byLabel.get(l.column) ?? new Set()).add(l.value));
  let compared: string | null = null;
  for (const [column, values] of byLabel) {
    if (values.size > 1) compared = column;
    else filters.push({ column, operator: 'equals', value: [...values][0]! });
  }

  const conditional = new Set(filters.map((f) => f.column));
  const free = named.filter((n) => !conditional.has(n) || tokens.some((t, i) => t.column === n && !used.has(i)));
  const numbers = free.filter((n) => kind(n) === 'number');
  const groups = free.filter((n) => accepts('group', kind(n)));
  const dates = free.filter((n) => kind(n) === 'date');
  // "by city", "per city", "which city": the column that makes the groups.
  const marker = tokens.findIndex((t, i) => t.column && accepts('group', kind(t.column)) && ['by', 'per', 'each', 'every', 'across', 'between', 'among', 'which', 'what', 'within'].includes(tokens[i - 1]?.word ?? ''));
  const by = compared ?? (marker >= 0 ? tokens[marker]!.column! : null) ?? groups.find((g) => !filters.some((f) => f.column === g)) ?? null;

  let measure = measureWords.find(([, p]) => p.test(plain))?.[0] ?? null;
  const hits = patterns.filter(([, p]) => p.test(plain)).map(([op]) => op);
  let operation: AskOperation | null = hits[0] ?? null;
  const plan = (op: AskOperation, column: string | null, other: string | null, m: FigureMeasure = 'mean'): Reading => ({
    plan: { operation: op, column, other, measure: m, filters: op === 'figure' || op === 'compare' ? filters : [] },
    ignored: leftovers(tokens, plain, op, used, filters, op === 'figure' || op === 'compare'),
    assumed,
  });

  if (operation === 'trend' && !profiles.some((p) => p.kind === 'date')) operation = hits[1] ?? null;
  if (operation === null && measure === null && numbers.length && by && comparative.test(plain)) operation = 'compare';
  if (operation === null && measure !== null) operation = 'figure';
  // "Is there a difference in average price between cities" asks for a comparison; "average price by city" for figures.
  if (operation === 'compare' && (!by || !numbers.length) && free.length >= 2) operation = 'relation';
  if (operation === null && free.length) operation = free.length >= 2 ? (numbers.length === 1 && by ? 'compare' : 'relation') : filters.length ? 'figure' : 'distribution';
  if (operation === null && filters.length) [operation, measure] = ['figure', 'count'];

  switch (operation) {
    case null:
      return { plan: null, ignored: [], assumed: [] };
    case 'figure': {
      let m = measure ?? 'count';
      const column = m === 'count' ? null : (numbers[0] ?? null);
      if ((m === 'max' || m === 'min') && marker >= 0 && column) {
        assumed.push(`Groups are ranked by their average ${column}. Choose "Largest" or "Smallest" for single values.`);
        m = 'mean';
      } else if (m !== 'count' && !column && by && !numbers.length) {
        // "What is the most common city?" has no number to work with.
        assumed.push('No column with numbers was named, so rows are counted.');
        m = 'count';
      }
      return plan('figure', m === 'count' ? null : column, by, m);
    }
    case 'compare':
      return plan('compare', numbers[0] ?? null, by, measure === 'median' ? 'median' : 'mean');
    case 'relation':
      if (free.length >= 2) return plan('relation', free[0]!, free[1]!);
      return plan('related', free[0] ?? target?.name ?? null, null);
    case 'trend': {
      const date = dates[0] ?? profiles.find((p) => p.kind === 'date')!.name;
      if (!dates.length) assumed.push(`"${date}" is used as the time.`);
      return plan('trend', numbers[0] ?? null, date);
    }
    case 'distribution':
    case 'predict':
      return plan(operation, free[0] ?? (operation === 'predict' ? (target?.name ?? null) : null), null);
    case 'missing':
    case 'unusual':
      return plan(operation, free[0] ?? null, null);
    default:
      return plan(operation, null, null);
  }
}

/** Marks the words that name a column or one of its labels. Longer names win over shorter ones. */
function locate(words: string[], profiles: ColumnProfile[]): Token[] {
  const names = profiles.map((p) => ({ name: p.name, words: split(p.name).map(singular) }));
  const labels = profiles.flatMap((p) =>
    p.kind === 'category' ? (p.top ?? []).map((t) => ({ column: p.name, value: t.value, words: split(t.value) })).filter((l) => l.words.length && l.words.join('').length >= 3 && !l.words.every((w) => common.has(w))) : [],
  );
  const tokens: Token[] = [];
  const at = (list: string[], i: number, same: (a: string, b: string) => boolean) => list.length > 0 && list.every((w, k) => i + k < words.length && same(w, words[i + k]!));
  for (let i = 0; i < words.length; ) {
    const longest = <T extends { words: string[] }>(list: T[]) => list.sort((a, b) => b.words.length - a.words.length)[0];
    const label = longest(labels.filter((l) => at(l.words, i, (a, b) => singular(a) === singular(b))));
    const column = longest(names.filter((n) => at(n.words, i, (a, b) => a === singular(b)))) ?? longest(names.filter((n) => at(n.words, i, (a, b) => slip(a, singular(b)))));
    if (column && (!label || column.words.length >= label.words.length)) {
      tokens.push({ word: column.name, column: column.name });
      i += column.words.length;
    } else if (label) {
      tokens.push({ word: label.value, label: { column: label.column, value: label.value } });
      i += label.words.length;
    } else {
      tokens.push({ word: words[i]! });
      i++;
    }
  }
  // Part of a longer name counts when it can only mean one column, and is not an ordinary word.
  for (const t of tokens) {
    if (t.column || t.label || common.has(t.word) || t.word.length < 3 || /^-?\d/.test(t.word)) continue;
    const word = singular(t.word);
    const hits = names.filter((n) => n.words.length > 1 && n.words.some((w) => w === word || slip(w, word)));
    const instruction = [...patterns, ...measureWords].some(([, p]) => p.test(t.word));
    if (hits.length === 1 && !instruction && !tokens.some((o) => o.column === hits[0]!.name)) t.column = hits[0]!.name;
  }
  return tokens;
}

function leftovers(tokens: Token[], plain: string, operation: AskOperation, used: Set<number>, filters: Filter[], filtering: boolean): string[] {
  const pattern = patterns.filter(([op]) => op === operation || (operation === 'related' && op === 'relation')).map(([, p]) => p);
  const understood = new Set([...pattern, ...measureWords.map(([, p]) => p), comparative].flatMap((p) => (new RegExp(p.source, 'g')[Symbol.match](plain) ?? []).flatMap((m) => m.split(' '))));
  const words = tokens.filter((t, i) => !t.column && !t.label && !used.has(i) && !common.has(t.word) && !understood.has(t.word)).map((t) => t.word);
  const conditions = filtering ? [] : filters.map((f) => `${f.column} ${operatorLabels[f.operator]} ${f.value}`);
  return [...new Set([...words, ...conditions])];
}

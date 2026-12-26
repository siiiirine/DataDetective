import { say } from '@/core/names';
import type { AnalysisMethod } from '@/core/investigation';
import { fUpper, tTwoSided } from '@/stats/distributions';
import { friedman, logistic, mcnemar, reliability, repeatedMeasures, type EffectRow } from '@/stats/designs';
import { moments } from '@/stats/moments';
import { holm } from '@/stats/multiple';
import { gamesHowell, repeatedPairs, type Pair } from '@/stats/pairwise';
import { regress } from '@/stats/regression';
import { brownForsythe } from '@/stats/tests';
import { describePairs, designTerms, doubt, invalid, pairTable, round, skewCheck, smallP, spread, strong, type Body, type Context } from './analysisParts';
import type { ChartData } from './chart';
import { inOrder, pick, splitBy, type Grouping, type Measure } from './variables';

/** Tests for studies with several factors, repeated measurements, questionnaires and yes/no outcomes. */
export function analyseDesign(context: Context): Body | null {
  const known: Partial<Record<AnalysisMethod, (c: Context) => Body>> = {
    'two-way-anova': twoWay, ancova, 'repeated-anova': repeated, friedman: repeated, 'mixed-anova': mixed, mcnemar: changed, reliability: scale, logistic: odds,
  };
  return known[context.request.method]?.(context) ?? null;
}

const effectColumns = ['Effect', 'F', 'Degrees of freedom', 'p-value', 'Partial eta squared'];
const degrees = ([a, b]: [number, number]) => `${round(a)}, ${round(b)}`;
const effectLine = (name: string, e: EffectRow) => [name, round(e.f), degrees(e.df), smallP(e.p), round(e.partial)];
const headline = (e: EffectRow, warnings: string[]): Body['result'] => ({ effect: { name: 'Partial eta squared', value: e.partial }, statistic: e.f, df: [...e.df], p: e.p, warnings });

/** Average per group, with one row of bars for each series. */
function averages(yLabel: string, xLabel: string, labels: string[], series: { name: string; values: (number | null)[] }[], used: number, total: number, title: string, notes: string[] = []): ChartData {
  return {
    title,
    xLabel,
    yLabel,
    shape: { kind: 'bars', labels, series },
    notes: [...notes, ...(used < total ? [`${(total - used).toLocaleString('en')} rows without a usable value in the chosen columns are left out.`] : [])],
    rowsUsed: used,
    rowsTotal: total,
    table: { columns: [xLabel, ...series.map((s) => s.name)], rows: labels.map((label, i) => [label, ...series.map((s) => (s.values[i] === null ? null : round(s.values[i]!)))]) },
  };
}
const mean = (values: ArrayLike<number>) => (values.length ? moments(values).mean : null);

/** Labels that occur, in their own order or as stored. */
const occurring = (g: Grouping, rows: Uint32Array) => {
  const present = new Set(Array.from(rows, (row) => g.codes[row]!));
  return inOrder(g).filter((code) => present.has(code));
};
type Terms = { name: string; values: Float64Array }[];
const products = (a: Terms, b: Terms): Terms => a.flatMap((x) => b.map((y) => ({ name: `${x.name} × ${y.name}`, values: x.values.map((v, i) => v * y.values[i]!) })));
const left = (terms: Terms, y: Float64Array) => ((fit) => ({ ss: fit.residuals.reduce((s, r) => s + r * r, 0), df: fit.df[1] }))(regress(terms, y));
const compared = (without: { ss: number; df: number }, withIt: { ss: number; df: number }, full: { ss: number; df: number }): EffectRow => {
  const [ss, df] = [Math.max(0, without.ss - withIt.ss), without.df - withIt.df];
  const f = ss / df / (full.ss / full.df);
  return { f, df: [df, full.df], p: fUpper(f, df, full.df), partial: ss / (ss + full.ss) };
};

function twoWay({ request, rows, outcome, others }: Context): Body {
  const [a, b] = others as [Grouping, Grouping];
  const y = pick((outcome as Measure).values, rows);
  const [codesA, codesB] = [occurring(a, rows), occurring(b, rows)];
  if (codesA.length < 2 || codesB.length < 2) throw invalid('Both groupings need at least two groups in the rows used.');
  if (codesA.length * codesB.length > 60) throw invalid(`These columns form ${codesA.length * codesB.length} combinations. The limit is 60. Merge small groups first.`);
  const inCell = new Map<string, number[]>();
  rows.forEach((row, i) => ((key) => inCell.set(key, [...(inCell.get(key) ?? []), y[i]!]))(`${a.codes[row]} ${b.codes[row]}`));
  const cell = (i: number, j: number) => inCell.get(`${i} ${j}`) ?? [];
  const empty = codesA.flatMap((i) => codesB.filter((j) => cell(i, j).length === 0).map((j) => `${a.labels[i]!} with ${b.labels[j]!}`));
  if (empty.length) throw invalid(`Every combination needs rows, and there are none for ${empty.slice(0, 3).join(', ')}${empty.length > 3 ? ` and ${empty.length - 3} more` : ''}. Merge groups, or test one grouping at a time.`);
  const [x, z] = [designTerms(a, rows), designTerms(b, rows)];
  const full = left([...x, ...z, ...products(x, z)], y);
  if (!(full.ss > 0)) throw invalid('The values do not vary inside the combinations.');
  const both = left([...x, ...z], y);
  const [first, second, together] = [compared(left(z, y), both, full), compared(left(x, y), both, full), compared(both, full, full)];
  const [name, one, two] = [say(request.outcome), say(a.column), say(b.column)];
  const lists = codesA.flatMap((i) => codesB.map((j) => ({ label: `${a.labels[i]!}, ${b.labels[j]!}`, values: Float64Array.from(cell(i, j)) })));
  const equal = lists.every((l) => l.values.length > 1) ? brownForsythe(lists.map((l) => l.values)) : null;
  const separate = [[one, first], [two, second]] as const;
  const clear = separate.filter(([, e]) => strong(e.p)).map(([n]) => n);
  return {
    title: `${name} by ${one} and ${two}`,
    evidence: [...separate.map(([n, e]) => ({ label: `Effect of ${n}`, value: `F(${degrees(e.df)}) = ${round(e.f)}, p = ${round(e.p)}` })), { label: `Whether the effect of ${one} depends on ${two}`, value: `F(${degrees(together.df)}) = ${round(together.f)}, p = ${round(together.p)}` }],
    result: headline(together, []),
    table: { columns: effectColumns, rows: [effectLine(one, first), effectLine(two, second), effectLine(`${one} × ${two}`, together)] },
    pairs: { title: 'The combinations', note: 'What the effects are calculated from.', columns: ['Combination', 'Rows', 'Mean', 'Standard deviation', 'Median'], rows: lists.map((l) => [l.label, ...spread(l.values)]) },
    checks: [
      ...(equal ? [{ label: 'Similar spread in all combinations', detail: strong(equal.p) ? 'The combinations differ in spread, so the p-values are less reliable.' : 'No clear difference in spread was found.', status: strong(equal.p) ? ('doubtful' as const) : ('met' as const) }] : []),
      ...skewCheck(lists),
    ],
    chart: averages(`Mean of ${request.outcome}`, a.column, codesA.map((i) => a.labels[i]!), codesB.map((j) => ({ name: b.labels[j]!, values: codesA.map((i) => mean(cell(i, j))) })), rows.length, a.ok.length, `Mean of ${name} by ${one} and ${two}`),
    interpretation: strong(together.p)
      ? `The effect of ${one} on ${name} depends on ${two}, so look at the combinations rather than at each grouping alone.`
      : `There is no clear sign that the effect of ${one} depends on ${two}. ${clear.length === 2 ? `Both ${one} and ${two} go with a different average of ${name}.` : clear.length ? `${clear[0]!} goes with a different average of ${name}; ${clear[0] === one ? two : one} shows no clear effect.` : 'Neither grouping shows a clear effect either. That is not proof that there is none: the sample may be too small.'}`,
  };
}

function ancova({ request, rows, outcome, others }: Context): Body {
  const group = others[0] as Grouping;
  const y = pick((outcome as Measure).values, rows);
  const codes = occurring(group, rows);
  if (codes.length < 2) throw invalid(`"${group.column}" has only one group in the rows used.`);
  if (codes.length > 10) throw invalid(`"${group.column}" has ${codes.length} groups. The limit here is 10.`);
  const held = others.slice(1).flatMap((v) => designTerms(v, rows));
  if (!held.length) throw invalid('The columns to hold constant do not vary in the rows used.');
  /** Dummy columns that compare every group with the given one. */
  const against = (base: number): Terms => codes.filter((c) => c !== base).map((c) => ({ name: `${group.labels[c]!} against ${group.labels[base]!}`, values: Float64Array.from(rows, (row) => (group.codes[row] === c ? 1 : 0)) }));
  const fits = codes.map((base) => regress([...against(base), ...held], y, request.confidence));
  const full = left([...against(codes[0]!), ...held], y);
  const effect = compared(left(held, y), full, full);
  const centre = held.map((t) => moments(t.values).mean);
  const adjusted = fits.map((fit) => fit.coefficients[0]!.value + centre.reduce((s, m, i) => s + m * fit.coefficients[codes.length + i]!.value, 0));
  const labels = codes.map((c) => group.labels[c]!);
  const raw: (Pair & { t: number })[] = codes.flatMap((_, b) =>
    codes.slice(0, b).map((__, a) => {
      // The model that takes group b as its base gives the difference from a, with its interval.
      const c = fits[b]!.coefficients[1 + a]!;
      return { a, b, difference: c.value, interval: c.interval, p: c.p, t: c.t };
    }),
  );
  const corrected = holm(raw.map((r) => tTwoSided(r.t, full.df)));
  const pairs = raw.map((r, i) => ({ ...r, p: corrected[i]! }));
  const numbers = others.slice(1).filter((v): v is Measure => v.group !== 'category').flatMap((v) => designTerms(v, rows));
  let slopes: EffectRow | null = null;
  if (numbers.length) {
    try {
      const wider = left([...against(codes[0]!), ...held, ...products(against(codes[0]!), numbers)], y);
      slopes = compared(full, wider, wider);
    } catch {
      slopes = null; // too few rows in a group to compare slopes
    }
  }
  const [name, by, constant] = [say(request.outcome), say(group.column), request.others.slice(1).map(say).join(', ')];
  const plain = splitBy(outcome as Measure, group, rows);
  const extra = fits[0]!.coefficients.slice(codes.length);
  return {
    title: `${name} by ${by}, with ${constant} held constant`,
    evidence: [{ label: 'Partial eta squared', value: round(effect.partial) }, ...extra.slice(0, 3).map((c) => ({ label: `Change per unit of ${c.name}`, value: round(c.value) }))],
    result: headline(effect, rows.length < 10 * (codes.length + held.length) ? ['There are fewer than 10 rows per term, so the model may fit noise.'] : []),
    table: { columns: [by, 'Rows', 'Mean', 'Adjusted mean'], rows: codes.map((_, i) => [labels[i]!, plain[i]!.values.length, round(moments(plain[i]!.values).mean), round(adjusted[i]!)]) },
    pairs: pairTable('Which groups differ, at equal values of the rest', 'Differences are between adjusted means. The p-values are corrected for the number of pairs (Holm); the intervals are not.', pairs, labels, by),
    checks: slopes ? [{ label: 'The same slope in every group', detail: strong(slopes.p) ? `The slopes differ between groups (p = ${round(slopes.p)}), so one adjusted difference does not describe all rows.` : 'No clear difference in slope was found.', status: strong(slopes.p) ? 'doubtful' : 'met' }] : [],
    chart: averages(`Adjusted mean of ${request.outcome}`, group.column, labels, [{ name: 'Adjusted mean', values: adjusted }], rows.length, group.ok.length, `Adjusted mean of ${name} by ${by}`),
    interpretation: strong(effect.p) ? `At equal values of ${constant}, ${name} is not the same in all groups of ${by}. ${describePairs(pairs, labels)}` : `Once ${constant} is held constant, the groups of ${by} do not clearly differ in ${name}. That is not proof that they are equal: the sample may be too small.`,
  };
}

function repeated({ request, rows, outcome, others }: Context): Body {
  const measures = [outcome, ...others] as Measure[];
  const columns = measures.map((m) => pick(m.values, rows));
  const names = measures.map((m) => say(m.column));
  const ranks = request.method === 'friedman';
  const pairs = repeatedPairs(columns, ranks, request.confidence);
  let result: Body['result'];
  let epsilon = 1;
  if (ranks) {
    const r = friedman(columns, request.confidence);
    if (!r) throw invalid('There is not enough data for this test, or the values do not vary.');
    result = { effect: r.effect, statistic: r.statistic.value, df: r.df!, p: r.p, warnings: r.warnings };
  } else {
    const r = repeatedMeasures(columns, new Uint8Array(rows.length), 1);
    if (!r) throw invalid('There is not enough data for this test, or the values do not vary.');
    epsilon = r.epsilon;
    result = headline(r.time, []);
  }
  const p = result.p!;
  return {
    title: `${names.slice(0, -1).join(', ')} and ${names.at(-1)!}, row by row`,
    evidence: [{ label: result.effect.name, value: round(result.effect.value) }, ...(ranks ? [] : [{ label: "Greenhouse and Geisser's epsilon (1 means no correction was needed)", value: round(epsilon) }])],
    result,
    table: { columns: ['Measurement', 'Rows', 'Mean', 'Standard deviation', 'Median'], rows: columns.map((c, i) => [names[i]!, ...spread(c)]) },
    pairs: pairTable(ranks ? 'Which measurements differ (Wilcoxon tests)' : 'Which measurements differ (paired t-tests)', `The p-values are corrected for the number of pairs (Holm)${ranks ? '.' : '; the intervals are not.'}`, pairs, names, ''),
    checks: ranks ? [] : skewCheck(columns.map((values, i) => ({ label: names[i]!, values }))),
    chart: averages('Mean', 'Measurement', names, [{ name: 'Mean', values: columns.map(mean) }], rows.length, outcome.ok.length, 'Mean of each measurement'),
    interpretation: strong(p) ? `The measurements are not all alike. ${describePairs(pairs, names)}` : doubt,
  };
}

function mixed({ request, rows, outcome, others }: Context): Body {
  const group = others[0] as Grouping;
  const measures = [outcome, ...others.slice(1)] as Measure[];
  const columns = measures.map((m) => pick(m.values, rows));
  const codes = occurring(group, rows);
  if (codes.length < 2) throw invalid(`"${group.column}" has only one group in the rows used.`);
  if (codes.length > 10) throw invalid(`"${group.column}" has ${codes.length} groups. The limit here is 10.`);
  const place = Array.from(rows, (row) => codes.indexOf(group.codes[row]!));
  const labels = codes.map((c) => group.labels[c]!);
  const small = labels.find((_, g) => place.filter((v) => v === g).length < 2);
  if (small !== undefined) throw invalid(`The group "${small}" has only one complete row.`);
  const r = repeatedMeasures(columns, place, codes.length);
  if (!r) throw invalid('There is not enough data for this test, or the values do not vary.');
  const [names, by] = [measures.map((m) => say(m.column)), say(group.column)];
  const changes = labels.map((label, g) => ({ label, values: columns.at(-1)!.map((v, i) => v - columns[0]![i]!).filter((_, i) => place[i] === g) }));
  const pairs = gamesHowellOrNone(changes.map((c) => c.values), request.confidence);
  const [together, between] = [r.interaction!, r.group!];
  const moved = [...changes].map((c) => ({ label: c.label, change: moments(c.values).mean })).sort((a, b) => b.change - a.change);
  const inCell = (j: number, g: number) => columns[j]!.filter((_, i) => place[i] === g);
  return {
    title: `Change from ${names[0]!} to ${names.at(-1)!} by ${by}`,
    evidence: moved.slice(0, 6).map((m) => ({ label: `Average change, ${m.label}`, value: round(m.change) })),
    result: headline(together, []),
    table: { columns: effectColumns, rows: [effectLine('Time (all groups together)', r.time), effectLine(`${by} (all times together)`, between), effectLine(`${by} × time`, together)] },
    ...(pairs ? { pairs: pairTable(`Which groups changed differently, from ${names[0]!} to ${names.at(-1)!}`, 'Differences are between average changes. The p-values and intervals are corrected for the number of pairs (Games-Howell).', pairs, labels, by) } : {}),
    checks: skewCheck(changes.map((c) => ({ label: `The change in ${c.label}`, values: c.values }))),
    chart: averages('Mean', 'Measurement', names, labels.map((name, g) => ({ name, values: columns.map((_, j) => mean(inCell(j, g))) })), rows.length, outcome.ok.length, `Mean of each measurement by ${by}`),
    interpretation: strong(together.p)
      ? `The groups of ${by} did not change in the same way. The average change was largest in ${moved[0]!.label} (${signed(moved[0]!.change)}) and smallest in ${moved.at(-1)!.label} (${signed(moved.at(-1)!.change)}).`
      : `There is no clear sign that the groups of ${by} changed differently. ${strong(r.time.p) ? 'Over all groups together, the measurements do differ. ' : ''}That is not proof that they changed equally: the sample may be too small.`,
  };
}
const signed = (value: number) => `${value > 0 ? '+' : ''}${round(value)}`.replace('-', '−');
const gamesHowellOrNone = (groups: Float64Array[], confidence: number): Pair[] | null => (groups.every((g) => g.length > 1 && moments(g).variance > 0) ? gamesHowell(groups, confidence) : null);

function changed({ request, rows, outcome, others }: Context): Body {
  const [first, second] = [outcome as Grouping, others[0] as Grouping];
  const texts = (g: Grouping) => occurring(g, rows).map((c) => g.labels[c]!);
  const labels = [...new Set([...texts(first), ...texts(second)])];
  if (labels.length !== 2) throw invalid(`Both columns must hold the same two answers. These hold ${labels.length}: ${labels.slice(0, 4).join(', ')}.`);
  const yes = request.success ?? labels.find((l) => /^(yes|true|1|oui|نعم|pass(ed)?|positive)$/i.test(l)) ?? labels[0]!;
  const no = labels.find((l) => l !== yes)!;
  const counts = [0, 0, 0, 0];
  for (const row of rows) counts[2 * Number(first.labels[first.codes[row]!] === yes) + Number(second.labels[second.codes[row]!] === yes)]!++;
  const [stayedNo, gained, lost, stayedYes] = counts as [number, number, number, number];
  const r = mcnemar(gained, lost, rows.length, request.confidence);
  if (!r) throw invalid('No row holds a different answer in the two columns, so there is no change to test.');
  const [a, b] = [say(first.column), say(second.column)];
  return {
    title: `Share of "${yes}" in ${a} and in ${b}, row by row`,
    evidence: [{ label: `"${yes}" in ${a}`, value: round((lost + stayedYes) / rows.length) }, { label: `"${yes}" in ${b}`, value: round((gained + stayedYes) / rows.length) }],
    result: { effect: r.effect, statistic: r.statistic.value, p: r.p, warnings: r.warnings },
    table: { columns: [`${a} \\ ${b}`, no, yes], rows: [[no, stayedNo, gained], [yes, lost, stayedYes]] },
    checks: [],
    interpretation: strong(r.p) ? `The share of "${yes}" ${r.effect.value > 0 ? 'rose' : 'fell'} from ${a} to ${b}: ${gained} changed to "${yes}" and ${lost} away from it.` : doubt,
  };
}

function scale({ request, rows, outcome, others }: Context): Body {
  const measures = [outcome, ...others] as Measure[];
  const items = measures.map((m) => pick(m.values, rows));
  const r = reliability(items, request.confidence);
  if (!r) throw invalid('Every question needs answers that vary, in at least three complete rows.');
  const names = measures.map((m) => say(m.column));
  const reversed = r.opposed.map((i) => names[i]!);
  // Turning the numbers of a question round changes only its sign here, whatever its scale.
  const turned = r.opposed.length ? reliability(items.map((x, i) => (r.opposed.includes(i) ? x.map((v) => -v) : x)), request.confidence) : null;
  const better = r.items.flatMap((item, i) => (item.without !== null && item.without > r.alpha + 0.02 ? [{ name: names[i]!, without: item.without }] : [])).sort((a, b) => b.without - a.without)[0];
  const written = (alpha: number) => alpha.toFixed(2).replace('-', '−');
  const words = (alpha: number) => (alpha < 0.6 ? 'too low for adding the questions into one score' : `usually called ${alpha >= 0.9 ? 'very high' : alpha >= 0.8 ? 'good' : alpha >= 0.7 ? 'acceptable' : 'questionable'}`);
  return {
    title: `How well ${measures.length} questions fit together`,
    evidence: [{ label: 'Questions', value: measures.length }, ...(turned ? [{ label: `Alpha with ${reversed.join(', ')} reversed`, value: round(turned.alpha) }] : []), { label: 'Average link of a question with the others', value: round(r.items.reduce((s, i) => s + i.correlation, 0) / measures.length) }],
    result: { effect: { name: "Cronbach's alpha", value: r.alpha, interval: r.interval }, statistic: r.alpha, p: null, warnings: rows.length < 50 ? ['With fewer than 50 complete rows, alpha is uncertain. Look at its interval.'] : [] },
    table: { columns: ['Question', 'Mean', 'Standard deviation', 'Link with the others', 'Alpha without it'], rows: r.items.map((item, i) => [names[i]!, round(moments(items[i]!).mean), round(Math.sqrt(moments(items[i]!).variance)), round(item.correlation), item.without === null ? null : round(item.without)]) },
    checks: [{ label: 'All questions point the same way', detail: reversed.length ? `${reversed.join(', ')} ${reversed.length === 1 ? 'goes' : 'go'} against the others. If ${reversed.length === 1 ? 'it is' : 'they are'} worded the other way round, reverse the scoring first: under Clean, create a column from a score of several questions and mark ${reversed.length === 1 ? 'it' : 'them'} as reversed.` : 'No question runs against the others.', status: reversed.length ? 'doubtful' : 'met' }],
    chart: averages('Link with the others', 'Question', names, [{ name: 'Link with the others', values: r.items.map((i) => i.correlation) }], rows.length, outcome.ok.length, 'How each question goes with the sum of the others'),
    interpretation: `Cronbach's alpha is ${written(r.alpha)}, which is ${words(r.alpha)}.${turned ? ` ${reversed.join(', ')} ${reversed.length === 1 ? 'runs' : 'run'} the other way. With the scoring reversed, alpha would be ${written(turned.alpha)}, which is ${words(turned.alpha)}.` : better ? ` Without ${better.name} it would be ${written(better.without)}.` : ''}`,
  };
}

function odds({ request, rows, outcome, others }: Context): Body {
  const y = outcome as Grouping;
  const codes = occurring(y, rows);
  if (codes.length !== 2) throw invalid(`Logistic regression needs an outcome with exactly two values. "${y.column}" has ${codes.length} in the rows used.`);
  const labels = codes.map((c) => y.labels[c]!);
  const success = request.success ?? labels.find((l) => /^(yes|true|1|oui|نعم|missing|pass(ed)?|positive)$/i.test(l)) ?? labels[1]!;
  if (!labels.includes(success)) throw invalid(`"${success}" does not occur in ${y.column}.`);
  const terms = others.flatMap((v) => designTerms(v, rows, request.curved));
  if (!terms.length) throw invalid('The predictors do not vary in the rows used.');
  if (rows.length * (terms.length + 1) ** 2 > 2e8) throw invalid('This model is too large for a browser tab. Use fewer columns.');
  const target = Float64Array.from(rows, (row) => (y.labels[y.codes[row]!] === success ? 1 : 0));
  const fit = logistic(terms, target, request.confidence);
  const hits = target.reduce((s, v) => s + v, 0);
  const rare = Math.min(hits, rows.length - hits);
  const clear = fit.coefficients.slice(1).filter((c) => strong(c.p));
  const name = y.missingness ? `gaps in ${say(y.column)}` : say(y.column);
  return {
    title: `Odds of "${success}" in ${name}, explained by ${request.others.map(say).join(', ')}`,
    evidence: [{ label: `Rows with "${success}"`, value: `${hits.toLocaleString('en')} of ${rows.length.toLocaleString('en')}` }, { label: 'Chance that a row with it is ranked above one without (AUC, 0.5 is guessing)', value: round(fit.auc) }],
    result: { effect: { name: "McFadden's R²", value: fit.mcfadden }, statistic: fit.chi, df: [fit.df], p: fit.p, warnings: rare < 10 * terms.length ? [`There are fewer than 10 rows of the rarer outcome per term (${rare} for ${terms.length}), so the odds ratios may be exaggerated.`] : [] },
    table: { columns: ['Term', 'Odds ratio', 'Low', 'High', 'p-value'], rows: fit.coefficients.map((c) => [c.name, round(Math.exp(c.value)), round(Math.exp(c.interval[0])), round(Math.exp(c.interval[1])), smallP(c.p)]) },
    checks: [],
    interpretation: strong(fit.p)
      ? `The predictors say something about whether ${name} is "${success}". ${clear.length ? `With the other terms held constant, ${clear.slice(0, 3).map((c) => `each unit of ${c.name} multiplies the odds by ${round(Math.exp(c.value))}`).join('; ')}.` : 'No single term has a clear effect on its own.'}`
      : doubt,
  };
}

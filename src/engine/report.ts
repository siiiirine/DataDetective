import { describeScope, type Finding } from '@/core/finding';
import { verdictLabels } from '@/core/investigation';
import { bestModel, metrics, models, type Experiment, type Metric } from '@/core/modelling';
import { forecastMethods, seriesMeasures, steps } from '@/core/series';
import { describeOperation } from '@/operations/apply';
import type { Totals } from '@/operations/preview';
import { methods, type MethodId } from '@/stats/methods';
import type { Project } from '@/storage/projects';
import type { Exploration } from './explore';
import { readRun } from './modelReading';
import type { ColumnProfile } from './profile';
import type { QualityReport } from './quality';

export interface ReportInput {
  project: Project;
  version: string;
  profiles: ColumnProfile[];
  quality: QualityReport;
  totals: { original: Totals; current: Totals };
  exploration: Exploration;
  /** SVG drawings by finding id, for discoveries, and by entry id, for recorded tests. */
  charts: Map<string, string>;
  appVersion: string;
  generatedAt: number;
}
export interface ReportSection {
  id: string;
  title: string;
  html: string;
}

export const reportDiscoveries = 6;

const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Column names and labels come from files, so everything is escaped. */
export const escapeHtml = (value: unknown) => String(value).replace(/[&<>"']/g, (c) => escapes[c]!);
const e = escapeHtml;
const p = (text: string) => `<p>${e(text)}</p>`;
const list = (items: string[]) => (items.length ? `<ul>${items.map((item) => `<li>${e(item)}</li>`).join('')}</ul>` : '');
const table = (columns: string[], rows: unknown[][]) =>
  `<table><thead><tr>${columns.map((c) => `<th scope="col">${e(c)}</th>`).join('')}</tr></thead><tbody>${rows
    .map((row) => `<tr>${row.map((cell) => `<td${typeof cell === 'number' ? ' class="n"' : ''}>${e(typeof cell === 'number' ? figure(cell) : cell)}</td>`).join('')}</tr>`)
    .join('')}</tbody></table>`;
const figure = (v: number) => new Intl.NumberFormat('en', { maximumSignificantDigits: 5 }).format(v);
const n = (v: number) => new Intl.NumberFormat('en').format(v);
const share = (part: number, total: number) => (part === 0 ? 'None' : total ? `${((100 * part) / total).toFixed(1)}%` : '0%');
const pText = (v: number) => (v < 0.001 ? 'p < 0.001' : `p = ${v.toFixed(3)}`);
const drawing = (svg: string | undefined) => (svg ? `<figure>${svg}</figure>` : '');

export function statistics(f: Finding): string {
  const parts = [
    f.effect && `${f.effect.name} = ${figure(Number(f.effect.value.toPrecision(3)))}${f.effect.interval ? ` (interval ${figure(Number(f.effect.interval[0].toPrecision(3)))} to ${figure(Number(f.effect.interval[1].toPrecision(3)))})` : ''}`,
    f.test && (f.test.pAdjusted === undefined ? pText(f.test.p) : `adjusted ${pText(f.test.pAdjusted)}`),
    describeScope(f.scope).replace(/^All/, 'all'),
  ];
  return `${parts.filter(Boolean).join('; ')}.`;
}

/** Every sentence is either written by the user or filled from a stored calculation. Sections with nothing to say are left out. */
export function buildReport(input: ReportInput): ReportSection[] {
  const { project, profiles, quality, totals, exploration, charts } = input;
  const applied = project.history.slice(0, project.applied);
  const discoveries = exploration.discoveries.slice(0, reportDiscoveries).map((id) => exploration.findings.find((f) => f.id === id)!);
  const tests = project.investigations.flatMap((i) => i.entries.filter((entry) => entry.type === 'test'));
  const outdated = tests.filter((t) => t.finding.datasetVersion !== input.version).length;
  const described = profiles.some((c) => project.descriptions[c.name]);
  const sections: (ReportSection | null)[] = [
    project.objective.trim() ? { id: 'objective', title: 'Objective', html: paragraphs(project.objective) } : null,
    {
      id: 'dataset',
      title: 'Dataset',
      html:
        p(`The file ${project.source.fileName} holds ${n(totals.original.rows)} rows and ${n(totals.original.columns)} columns. ${totals.original.missing ? `${share(totals.original.missing, totals.original.cells)} of its cells are empty.` : 'No cell is empty.'}${totals.original.unreadable ? ` ${n(totals.original.unreadable)} cells could not be read as their column's type.` : ''}`) +
        (project.origin ? p(`Source: ${project.origin}`) : '') +
        table(
          ['Column', ...(described ? ['Meaning'] : []), 'Type', 'Missing', 'Different values', 'Typical values'],
          profiles.map((c) => [c.name, ...(described ? [project.descriptions[c.name] ?? ''] : []), c.kind, share(c.missing, c.rows), c.distinct, typical(c)]),
        ),
    },
    {
      id: 'quality',
      title: 'Data quality',
      html:
        table(['Measure', 'Score', 'How it is calculated'], quality.scores.map((s) => [s.name, scoreText(s.value), s.formula])) +
        (quality.issues.length ? `<h3>Issues found</h3>${table(['Issue', 'Column', 'Severity', 'Affected'], quality.issues.map((i) => [i.title, i.column ?? 'Whole table', i.severity, `${n(i.affected)} of ${n(i.total)}`]))}` : p('The checks found no issues in the data as analysed.')) +
        (quality.issues.some((i) => i.kind === 'heuristic') ? p('Some of these checks are rules of thumb and may be wrong. An unusual value is not necessarily an error.') : ''),
    },
    {
      id: 'cleaning',
      title: 'Cleaning',
      html: applied.length
        ? `${p('These changes were made, in this order. The original file is unchanged.')}<ol>${applied.map((op) => `<li>${e(describeOperation(op))}</li>`).join('')}</ol>${p(`Before: ${n(totals.original.rows)} rows, ${n(totals.original.missing)} empty cells. After: ${n(totals.current.rows)} rows, ${n(totals.current.missing)} empty cells.`)}`
        : p('The data was analysed as it is in the file. No changes were made.'),
    },
    {
      id: 'discoveries',
      title: 'Exploration',
      html:
        p(
          exploration.tests
            ? `${n(exploration.tests)} tests compared the columns with each other. ${n(exploration.passed)} passed after a Benjamini-Hochberg correction for the number of tests.${exploration.sample ? ` They used a random sample of ${n(exploration.sample.rows)} rows (seed ${exploration.sample.seed}).` : ''}`
            : 'No statistical test applied to these columns.',
        ) +
        (discoveries.length ? discoveries.map((f) => `<h3>${e(f.title)}</h3>${p(statistics(f))}${drawing(charts.get(f.id))}`).join('') : p('No pattern stood out.')) +
        (exploration.discoveries.length > discoveries.length ? p(`${n(exploration.discoveries.length - discoveries.length)} more findings are in the project.`) : ''),
    },
    project.media
      ? {
          id: 'media',
          title: { images: 'Checks of the images', signals: 'Checks of the signals', texts: 'Checks of the texts' }[project.media.kind],
          html: p(`Each row of the table describes one of ${n(project.media.items)} items. Their content was compared before the analysis.`) + list(project.media.findings) + (project.prepared.out.length || Object.keys(project.prepared.labels).length ? p(`For training, ${n(project.prepared.out.length)} items were left out and ${n(Object.keys(project.prepared.labels).length)} labels were corrected. The table shows the data before these decisions.`) : ''),
        }
      : null,
    project.investigations.some((i) => i.entries.length > 0)
      ? {
          id: 'investigations',
          title: 'Investigations',
          html: project.investigations
            .filter((i) => i.entries.length > 0)
            .map(
              (i) =>
                `<h3>${e(i.question)}</h3>${i.hypothesis ? p(`Hypothesis: ${i.hypothesis}`) : ''}<p>Status: <strong>${e(verdictLabels[i.verdict])}</strong></p>` +
                i.entries
                  .map((entry) => {
                    if (entry.type === 'test') return `<h4>${e(entry.finding.title)}</h4>${p(entry.interpretation)}${p(`${methods[entry.finding.method.id as MethodId].name}. ${statistics(entry.finding)}`)}${drawing(charts.get(entry.id))}`;
                    if (entry.type === 'verdict') return entry.text ? p(`Conclusion (${verdictLabels[entry.verdict].toLowerCase()}): ${entry.text}`) : '';
                    return entry.type === 'note' ? p(`Note: ${entry.text}`) : '';
                  })
                  .join(''),
            )
            .join(''),
        }
      : null,
    predictions(project.experiments, input.version),
    project.charts.some((c) => charts.has(c.id)) ? { id: 'charts', title: 'Selected charts', html: project.charts.map((c) => drawing(charts.get(c.id))).join('') } : null,
    forecasts(project, input.version, charts),
    project.report.conclusions.trim() ? { id: 'conclusions', title: 'Conclusions', html: paragraphs(project.report.conclusions) } : null,
    { id: 'limitations', title: 'Limitations', html: list(limitations(input, tests.map((t) => t.finding), outdated)) },
    next(project, exploration),
    { id: 'methods', title: 'Methods', html: methodList([...discoveries, ...tests.map((t) => t.finding)]) },
    {
      id: 'reproducibility',
      title: 'Reproducing this report',
      html:
        table(
          ['Item', 'Value'],
          [
            ['Program', `DataDetective ${input.appVersion}`],
            ['File', `${project.source.fileName} (${n(project.source.bytes)} bytes)`],
            ['File fingerprint (SHA-256)', project.source.sha256],
            ['Version of the data analysed', input.version],
            ['Import settings', Object.keys(project.settings).length ? JSON.stringify(project.settings) : 'Detected automatically'],
            ...(project.holdout ? [['Rows held back', `${Math.round(100 * project.holdout.share)}%, seed ${project.holdout.seed}`]] : []),
            ['Report made', new Date(input.generatedAt).toISOString()],
          ],
        ) + (applied.length ? `<details><summary>Cleaning steps in machine-readable form</summary><pre>${e(JSON.stringify(applied, null, 1))}</pre></details>` : ''),
    },
  ];
  return sections.filter((s) => s !== null);
}

/** Rounded down, so that a table with a single fault never shows 100%. */
const scoreText = (value: number) => (value === 1 ? '100%' : `${(Math.floor(1000 * value) / 10).toFixed(1)}%`);

const paragraphs = (text: string) => text.trim().split(/\n{2,}/).map((part) => `<p>${e(part).replace(/\n/g, '<br>')}</p>`).join('');

function typical(c: ColumnProfile): string {
  if (c.numeric) return `median ${figure(c.numeric.median)}, from ${figure(c.numeric.min)} to ${figure(c.numeric.max)}`;
  if (c.dates) return `${new Date(c.dates.min).toISOString().slice(0, 10)} to ${new Date(c.dates.max).toISOString().slice(0, 10)}`;
  return c.kind === 'text' ? 'free text' : (c.top ?? []).slice(0, 3).map((t) => `${t.value} (${n(t.count)})`).join(', ');
}

function limitations({ project, exploration, quality }: ReportInput, tested: Finding[], outdated: number): string[] {
  const doubtful = tested.flatMap((f) => f.assumptions.filter((a) => a.status === 'doubtful').map((a) => `${f.title}: ${a.statement}`));
  return [
    'The results describe associations in this dataset. They do not show what causes what.',
    ...(project.holdout ? [] : ['No rows were held back, so patterns suggested by this data have not been tested on data that did not suggest them.']),
    ...(outdated ? [`${outdated === 1 ? 'One recorded test was' : `${outdated} recorded tests were`} run on an earlier version of the data.`] : []),
    ...(quality.issues.some((i) => i.severity === 'high') ? ['Serious quality issues remain in the data. See Data quality.'] : []),
    ...(exploration.sample ? ['The exploration used a sample of the rows.'] : []),
    ...exploration.skipped.map((s) => `${s.column} was left out of the exploration. ${s.reason}`),
    ...doubtful,
    'Whether rows are independent of each other, and whether they represent a wider group, cannot be checked from the file.',
  ];
}

function next(project: Project, exploration: Exploration): ReportSection | null {
  const open = project.investigations.filter((i) => i.verdict === 'open' || i.verdict === 'inconclusive').map((i) => i.question);
  const untouched = exploration.discoveries
    .slice(0, reportDiscoveries)
    .map((id) => exploration.findings.find((f) => f.id === id)!)
    .filter((f) => !project.investigations.some((i) => i.entries.some((entry) => entry.type === 'test' && f.variables.every((v) => entry.finding.variables.includes(v)))))
    .map((f) => `Follow up: ${f.title}`);
  const items = [...new Set([...open, ...untouched])];
  return items.length ? { id: 'next', title: 'Open questions', html: list(items) } : null;
}

const outdatedNote = p('Made with an earlier version of the data.');

/** One run for each target: the latest that was finally tested, or else the latest. */
function predictions(runs: Experiment[], version: string): ReportSection | null {
  const targets = [...new Set(runs.map((r) => r.config.target))];
  if (!targets.length) return null;
  const html = targets.map((target) => {
    const all = runs.filter((r) => r.config.target === target);
    const run = all.findLast((r) => r.test) ?? all.at(-1)!;
    const { config, results, rows, test } = run;
    const metric = metrics[config.metric];
    const best = bestModel(results, config.metric);
    const split = { random: 'at random', time: `by time (${config.splitBy})`, group: `by group (${config.splitBy})` }[config.split];
    return (
      `<h3>Predicting ${e(target)}</h3>` +
      (run.datasetVersion === version ? '' : outdatedNote) +
      readRun(run).map((r) => p(r.text)).join('') +
      table(
        ['Model', `${metric.name} in validation`, 'Standard deviation', 'On training rows'],
        results.map((r) => [models[r.model].name + (r === best ? ' (best)' : ''), r.validation[config.metric]?.mean ?? r.skipped ?? 'n/a', r.validation[config.metric]?.sd ?? '', r.training[config.metric]?.mean ?? '']),
      ) +
      p(`Columns used: ${config.features.map((f) => f.name).join(', ')}. ${n(rows.train)} training rows, split ${split} into ${config.folds} folds; ${n(rows.test)} test rows were set aside; seed ${config.seed}. ${metric.help}`) +
      (test
        ? `<h4>Final test of ${e(models[test.model].name)}</h4>${table(['Measure', 'Score', '95% interval'], (Object.entries(test.scores) as [Metric, { value: number | null; low: number | null; high: number | null }][]).map(([m, s]) => [metrics[m].name, s.value ?? 'n/a', s.low === null || s.high === null ? 'n/a' : `${figure(Number(s.low.toPrecision(3)))} to ${figure(Number(s.high.toPrecision(3)))}`]))}`
        : p('The final test on the rows set aside has not been done.')) +
      (all.length > 1 ? p(`${all.length} runs were made for this target. Comparing many runs favours lucky ones, so trust the final test most.`) : '') +
      run.warnings.map(p).join('')
    );
  });
  return { id: 'predictions', title: 'Predictions', html: html.join('') + p('A model that predicts well does not show what causes the outcome.') };
}

function forecasts({ forecasts }: Project, version: string, charts: Map<string, string>): ReportSection | null {
  if (!forecasts.length) return null;
  return {
    id: 'forecasts',
    title: 'Forecasts',
    html: forecasts
      .map((f) => {
        const what = f.request.value ? `${seriesMeasures[f.request.measure]} of ${f.request.value}` : seriesMeasures.count;
        const day = (at: number) => new Date(at).toISOString().slice(0, f.step === 'hour' ? 16 : 10).replace('T', ' ');
        const score = f.scores.find((s) => s.method === f.method)!;
        return (
          `<h3>${e(what)} by ${steps[f.step].name.toLowerCase()}</h3>` +
          (f.datasetVersion === version ? '' : outdatedNote) +
          drawing(charts.get(f.id)) +
          p(`${forecastMethods[f.method].name}. ${score.detail ? `${score.detail}. ` : ''}In ${f.origins} tests on past periods it was off by ${figure(Number(score.mae.toPrecision(3)))} on average.${f.season > 1 ? ` Season of ${f.season} ${steps[f.step].many}.` : ''}${f.log ? ' Calculated on a logarithmic scale.' : ''}`) +
          table(['Method', 'Average error', 'Error relative to the simplest method', 'Values inside the interval'], f.scores.map((s) => [forecastMethods[s.method].name, Number(s.mae.toPrecision(3)), s.mase === null ? 'n/a' : Number(s.mase.toPrecision(3)), `${Math.round(100 * s.coverage)}%`])) +
          table([steps[f.step].name, 'Forecast', `Low (${Math.round(100 * f.level)}%)`, 'High'], f.points.slice(0, 24).map((q) => [day(q.at), q.value, q.low, q.high])) +
          (f.points.length > 24 ? p(`The first 24 of ${f.points.length} periods are listed.`) : '')
        );
      })
      .join('') + p('A forecast continues past patterns. It cannot foresee events that never happened before.'),
  };
}

function methodList(findings: Finding[]): string {
  const used = [...new Set(findings.map((f) => f.method.id))].filter((id): id is MethodId => id in methods);
  if (!used.length) return p('No statistical test is reported.');
  return used
    .map((id) => {
      const m = methods[id];
      return `<h3>${e(m.name)}</h3>${p(m.question)}${p(`Null hypothesis: ${m.nullHypothesis}`)}${p('Assumptions:')}${list([...m.assumptions])}${p('Limits:')}${list([...m.limitations])}`;
    })
    .join('');
}

const style = `
:root{color-scheme:light}*{box-sizing:border-box}
body{margin:0;background:#fff;color:#161c2c;font:16px/1.6 'IBM Plex Sans',system-ui,sans-serif}
main{max-width:52rem;margin:0 auto;padding:3rem 1.5rem}
h1{font-size:2rem;line-height:1.2;margin:0 0 .5rem}h2{font-size:1.35rem;margin:2.75rem 0 .75rem;padding-top:1rem;border-top:1px solid #d3d9e6}
h3{font-size:1.05rem;margin:1.75rem 0 .4rem}h4{font-size:1rem;margin:1.25rem 0 .25rem}p{margin:.5rem 0}
.meta{color:#55607a}nav ol{columns:2;padding-left:1.25rem}a{color:#5b34c9}
table{border-collapse:collapse;width:100%;margin:.75rem 0;font-size:.875rem}th,td{text-align:left;vertical-align:top;padding:.4rem .6rem;border-bottom:1px solid #d3d9e6;overflow-wrap:anywhere}
th{background:#eceff7;font-weight:600}td.n{font-variant-numeric:tabular-nums}
figure{margin:1rem 0;break-inside:avoid}svg{max-width:100%;height:auto}pre{white-space:pre-wrap;overflow-wrap:anywhere;font-size:.75rem}
@media(max-width:40rem){nav ol{columns:1}table{display:block;overflow-x:auto}}
@media print{main{max-width:none;padding:0}h2,h3,h4{break-after:avoid}tr{break-inside:avoid}nav{display:none}@page{margin:18mm 16mm}}
`;

/** One file that needs nothing else: no scripts, no fonts or images from elsewhere. */
export function reportDocument(project: Project, sections: ReportSection[], generatedAt: number): string {
  const shown = sections.filter((s) => !project.report.hidden.includes(s.id));
  const day = new Date(generatedAt).toLocaleDateString('en', { dateStyle: 'long' });
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${e(project.name)}</title><style>${style}</style></head>
<body><main aria-label="Report"><h1>${e(project.name)}</h1><p class="meta">${[project.report.author.trim(), day, `${project.source.fileName}`].filter(Boolean).map(e).join(' · ')}</p>
<nav aria-label="Contents"><ol>${shown.map((s) => `<li><a href="#${s.id}">${e(s.title)}</a></li>`).join('')}</ol></nav>
${shown.map((s) => `<section id="${s.id}"><h2>${e(s.title)}</h2>${s.html}</section>`).join('\n')}
</main></body></html>`;
}

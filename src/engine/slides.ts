import { verdictLabels } from '@/core/investigation';
import type { Finding } from '@/core/finding';
import type { Totals } from '@/operations/preview';
import type { Project } from '@/storage/projects';
import type { Exploration } from './explore';
import type { QualityReport } from './quality';
import { escapeHtml as e, statistics } from './report';

export interface Slide {
  id: string;
  title: string;
  /** Shown large, one below the other. */
  figures?: { value: string; label: string }[];
  points?: string[];
  chart?: string;
  /** Small print: how sure this is, and how it was calculated. */
  note?: string;
  opening?: boolean;
}

const capital = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const n = (value: number) => value.toLocaleString('en');
const largestFindings = 5;

/** A talk made of what the project really contains. Nothing is written that was not calculated or typed by its author. */
export function buildSlides({ project, version, quality, totals, exploration, charts, generatedAt }: {
  project: Project;
  version: string;
  quality: QualityReport;
  totals: { original: Totals; current: Totals };
  exploration: Exploration;
  charts: Map<string, string>;
  generatedAt: number;
}): Slide[] {
  const chart = (id: string) => (charts.has(id) ? { chart: charts.get(id)! } : {});
  const tests = project.investigations.flatMap((i) => i.entries.flatMap((entry) => (entry.type === 'test' && entry.finding.datasetVersion === version ? [{ entry, investigation: i }] : [])));
  const findings = exploration.discoveries.slice(0, largestFindings).flatMap((id): Finding[] => exploration.findings.filter((f) => f.id === id));
  const serious = quality.issues.filter((i) => i.severity === 'high' || i.severity === 'medium');
  const conclusions = project.report.conclusions.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  const { original, current } = totals;
  const caution = [
    ...(findings.length || tests.length ? ['A relationship between two columns does not show that one causes the other.'] : []),
    ...(exploration.sample ? [`The exploration used a random sample of ${n(exploration.sample.rows)} rows.`] : []),
    ...(findings.length ? [`${n(exploration.tests)} comparisons were made. At most 5% of those shown as found are expected to be chance.`] : []),
    ...(tests.length > 1 ? [`${tests.length} tests were chosen by hand. Their p-values are not corrected for this number.`] : []),
    ...(serious.length ? [`The data still has ${serious.length === 1 ? 'one issue' : `${serious.length} issues`} of medium or high severity.`] : []),
  ];
  return [
    { id: 'title', title: project.name, opening: true, points: [project.objective.trim(), [project.report.author.trim(), new Date(generatedAt).toLocaleDateString('en', { dateStyle: 'long' })].filter(Boolean).join(' · ')].filter(Boolean) },
    {
      id: 'data',
      title: 'The data',
      figures: [
        { value: n(current.rows), label: project.media ? { images: 'images', signals: 'signals', texts: 'texts' }[project.media.kind] : 'rows' },
        { value: n(current.columns), label: 'columns' },
        { value: current.cells ? `${((100 * current.missing) / current.cells).toFixed(current.missing ? 1 : 0)}%` : '0%', label: 'of the cells are empty' },
      ],
      ...(project.origin.trim() ? { note: project.origin } : {}),
    },
    ...(project.applied || serious.length
      ? [
          {
            id: 'quality',
            title: 'How good is the data?',
            points: [
              ...(project.applied ? [`${project.applied === 1 ? 'One cleaning step' : `${project.applied} cleaning steps`}: ${n(original.rows)} rows before, ${n(current.rows)} after.`] : ['The data was used as it is.']),
              ...serious.slice(0, 4).map((i) => `${i.column ? `${i.column}: ` : ''}${i.title.charAt(0).toLowerCase()}${i.title.slice(1)}, ${n(i.affected)} of ${n(i.total)}`),
            ],
          },
        ]
      : []),
    ...findings.map((f): Slide => ({ id: f.id, title: capital(f.title), ...chart(f.id), note: statistics(f) })),
    ...tests.map(({ entry, investigation }): Slide => ({ id: entry.id, title: investigation.question, points: [entry.interpretation], ...chart(entry.id), note: `${verdictLabels[investigation.verdict]}. ${statistics(entry.finding)}` })),
    ...(conclusions.length ? [{ id: 'conclusions', title: 'Conclusions', points: conclusions }] : []),
    ...(caution.length ? [{ id: 'caution', title: 'What to keep in mind', points: caution }] : []),
  ];
}

const style = `
*{box-sizing:border-box}html{scroll-snap-type:y mandatory}body{margin:0;background:#fff;color:#14181b;font:clamp(16px,1.9vw,28px)/1.45 'IBM Plex Sans',system-ui,sans-serif}
section{height:100vh;scroll-snap-align:start;padding:7vh 7vw;display:grid;align-content:center;gap:3vh;overflow:hidden;position:relative;border-bottom:1px solid #d2d8dc}
h1,h2{font-weight:650;letter-spacing:-.02em;line-height:1.08;margin:0;text-wrap:balance;overflow-wrap:anywhere}h1{font-size:2.9em}h2{font-size:1.8em}p,ul{margin:0}ul{padding-left:1.1em;display:grid;gap:.5em;max-width:46em}
dl{display:flex;flex-wrap:wrap;gap:2.5em 4em;margin:0}dt{font-size:3.4em;font-weight:650;letter-spacing:-.03em;line-height:1}dd{margin:.3em 0 0;color:#525c64}
svg{max-height:58vh;width:100%;height:auto}.note{color:#525c64;font-size:.68em;max-width:70em}.no{position:absolute;right:3vw;bottom:3vh;color:#525c64;font-size:.6em}
@media print{@page{size:297mm 167mm;margin:0}section{height:167mm;break-after:page;border:0}}`;

/** All slides in one page without scripts: scroll or press the space bar to move on, print it for a PDF. */
export function slidesDocument(name: string, slides: Slide[]): string {
  const one = (s: Slide, i: number) => {
    const heading = s.opening ? 'h1' : 'h2';
    return `<section aria-label="Slide ${i + 1}"><${heading}>${e(s.title)}</${heading}>${
      s.figures ? `<dl>${s.figures.map((f) => `<div><dt>${e(f.value)}</dt><dd>${e(f.label)}</dd></div>`).join('')}</dl>` : ''
    }${s.points?.length ? (s.opening || s.points.length === 1 ? s.points.map((t) => `<p>${e(t)}</p>`).join('') : `<ul>${s.points.map((t) => `<li>${e(t)}</li>`).join('')}</ul>`) : ''}${s.chart ?? ''}${s.note ? `<p class="note">${e(s.note)}</p>` : ''}<span class="no">${i + 1}</span></section>`;
  };
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${e(name)}</title><style>${style}</style></head>
<body><main>${slides.map(one).join('\n')}</main></body></html>`;
}

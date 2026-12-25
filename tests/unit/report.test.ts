import { readFileSync, statSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { gallery } from '@/content/gallery';
import { analysisSchema } from '@/core/investigation';
import { categoryColumn, createDataset, numberColumn, type Dataset } from '@/data/column';
import { importFile } from '@/data/parse';
import { analyse } from '@/engine/analyse';
import { explore, exploreDefaults } from '@/engine/explore';
import { profileDataset } from '@/engine/profile';
import { inspectQuality } from '@/engine/quality';
import { buildReport, reportDocument } from '@/engine/report';
import { applyOperation } from '@/operations/apply';
import { totals } from '@/operations/preview';
import { projectSchema, type Project } from '@/storage/projects';

const tick = () => Promise.resolve();
const make = (change: object = {}): Project =>
  projectSchema.parse({ id: 'p', name: '<b>Flats</b>', createdAt: 0, updatedAt: 0, source: { fileName: 'f.csv', bytes: 10, sha256: 'a'.repeat(64) }, rows: 60, columns: 2, settings: {}, history: [], applied: 0, ...change });

async function report(original: Dataset, project: Project) {
  const data = project.history.slice(0, project.applied).reduce(applyOperation, original);
  const profiles = profileDataset(data);
  const exploration = await explore(data, profiles, 'v2', exploreDefaults, tick);
  const sections = buildReport({ project, version: 'v2', profiles, quality: inspectQuality(data, profiles, 0), totals: { original: totals(original), current: totals(data) }, exploration, charts: new Map(), appVersion: '1', generatedAt: 0 });
  return { sections, html: reportDocument(project, sections, 0) };
}
const data = createDataset([
  numberColumn('<script>alert(1)</script>', Array.from({ length: 60 }, (_, i) => i)),
  categoryColumn('g', Array.from({ length: 60 }, (_, i) => (i < 30 ? '"><img src=x>' : 'b'))),
]);

describe('report', () => {
  it('never lets text from a file become markup', async () => {
    const { html } = await report(data, make());
    expect(html).not.toMatch(/<script|<img|<b>/);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
  it('leaves out what was not written or done, and says when nothing was cleaned', async () => {
    const { sections } = await report(data, make());
    const ids = sections.map((s) => s.id);
    expect(sections.find((s) => s.id === 'quality')!.html).toMatch(/Completeness<\/td><td>100%/);
    expect(ids).not.toContain('objective');
    expect(ids).not.toContain('conclusions');
    expect(ids).not.toContain('investigations');
    expect(sections.find((s) => s.id === 'cleaning')!.html).toContain('No changes were made');
  });
  it('records cleaning, outdated tests and hidden sections', async () => {
    const analysis = analysisSchema.parse({ method: 'welch-t', outcome: data.columns[0]!.name, others: ['g'] });
    const { finding, interpretation } = analyse(data, analysis, 'v1');
    const project = make({
      history: [{ type: 'drop-columns', columns: ['g'] }],
      applied: 0,
      report: { hidden: ['quality'], conclusions: 'First.\n\nSecond.' },
      investigations: [{ id: 'i', createdAt: 0, question: 'Q?', hypothesis: 'H', verdict: 'inconclusive', start: null, entries: [{ id: 't', at: 1, type: 'test', analysis, finding, interpretation }] }],
    });
    const { sections, html } = await report(data, project);
    const text = (id: string) => sections.find((s) => s.id === id)!.html;
    expect(text('cleaning')).toContain('No changes were made'); // an undone step is not reported
    expect(text('limitations')).toContain('earlier version of the data');
    expect(text('investigations')).toContain('Inconclusive');
    expect(text('next')).toContain('Q?');
    expect(html).not.toContain('id="quality"');
    expect(html).toContain('<p>First.</p><p>Second.</p>');
  });
});

describe('sample datasets', () => {
  it.each(gallery.map((d) => [d.id, d] as const))('%s matches its description and its questions can be run', async (id, item) => {
    const path = `public/gallery/${id}.csv`;
    const bytes = readFileSync(path);
    const { dataset: table, report: imported } = await importFile(`${id}.csv`, bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), {}, tick);
    expect(imported.malformedCount).toBe(0);
    expect(table.rowCount).toBe(item.rows);
    expect(statSync(path).size).toBe(item.bytes);
    expect(table.columns.map((c) => c.name)).toEqual(Object.keys(item.dictionary));
    expect(item.licence).not.toBe('');
    for (const q of item.questions) if (q.start) expect(() => analyse(table, q.start!, 'v'), q.question).not.toThrow();
  });
});

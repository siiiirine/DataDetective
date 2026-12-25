import { useNavigate } from '@tanstack/react-router';
import { useState, type ReactNode } from 'react';
import { examples } from '@/content/examples';
import { gallery, type SampleDataset } from '@/content/gallery';
import { mediaSamples, type MediaSample } from '@/content/mediaSamples';
import previews from '@/content/previews.json';
import { useMediaImport } from '@/session/media';
import { useOpenExample } from '@/session/example';
import { useOpenSample } from '@/session/sample';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { DataTable } from '@/ui/DataTable';
import { Dialog } from '@/ui/Dialog';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, Select } from '@/ui/form';
import { bytes, plural } from '@/ui/format';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { Sketch, type SketchData } from '@/ui/Sketch';

const all = 'All subjects';
const sketches: Record<string, SketchData> = previews;

function Card({ picture, title, text, facts, children }: { picture: ReactNode; title: string; text: string; facts: string; children: ReactNode }) {
  return (
    <li className="flex flex-col overflow-hidden rounded-lg border border-line bg-surface transition-[border-color,box-shadow,translate] duration-200 hover:-translate-y-0.5 hover:border-muted hover:shadow-lift">
      <div className="h-36 overflow-hidden border-b border-line bg-canvas">{picture}</div>
      <div className="flex flex-1 flex-col p-5">
        <h3 className="font-display text-lg leading-snug font-semibold">{title}</h3>
        <p className="mt-1.5 text-sm leading-relaxed text-muted">{text}</p>
        <p className="mt-3 text-xs text-muted">{facts}</p>
        <div className="mt-auto flex gap-2 pt-4">{children}</div>
      </div>
    </li>
  );
}

export function Datasets() {
  const { progress, error } = useSession();
  const [subject, setSubject] = useState(all);
  const [expanded, setExpanded] = useState<SampleDataset | null>(null);
  const media = useMediaImport();
  const busy = progress ?? media.progress;
  const problem = error ?? media.error;
  const open = useOpenSample();
  const openExample = useOpenExample();
  const navigate = useNavigate();
  const shown = gallery.filter((d) => subject === all || d.category === subject);

  const start = async (item: SampleDataset) => {
    const id = await open(item.id, true);
    if (id) await navigate({ to: '/project/$id/overview', params: { id } });
  };

  const startMedia = async (item: MediaSample) => {
    const file = async () => {
      const response = await fetch(`${import.meta.env.BASE_URL}gallery/media/${item.file}`);
      if (!response.ok) throw new Error('The sample dataset could not be read. Check the connection and try again.');
      return { path: item.file, blob: await response.blob() };
    };
    const id = await media.sample(file, { name: item.title, objective: item.description, origin: `${item.source} Licence: ${item.licence}.` });
    if (id) await navigate({ to: '/project/$id/items', params: { id } });
  };

  return (
    <>
      <h1 className="text-4xl font-semibold sm:text-5xl">Sample datasets</h1>
      <p className="mt-3 max-w-2xl leading-relaxed text-muted">
        Real data with documented permission, and data invented for practice, which is marked as such.
      </p>
      {busy && (
        <div className="mt-6 max-w-md">
          <ProgressNotice progress={busy} />
        </div>
      )}
      {problem && (
        <div className="mt-6">
          <ErrorNotice error={problem} />
        </div>
      )}
      {subject === all && (
        <section aria-labelledby="media" className="mt-10">
          <h2 id="media" className="text-2xl font-semibold">
            Images and signals
          </h2>
          <ul className="arrive-children mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {mediaSamples.map((item) => (
              <Card
                key={item.id}
                picture={item.picture ? <img src={`${import.meta.env.BASE_URL}gallery/media/${item.picture}`} alt="" loading="lazy" className="size-full object-cover" style={item.id === 'digits' ? { imageRendering: 'pixelated' } : undefined} /> : <Sketch data={sketches[item.id]!} />}
                title={item.title}
                text={item.description}
                facts={`${item.kind} · ${plural(item.items, 'item')} · ${bytes(item.bytes)} · ${item.licence}`}
              >
                <Button disabled={busy !== null} aria-label={`Open ${item.title}`} onClick={() => void startMedia(item)}>
                  Open
                </Button>
              </Card>
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="tables" className="mt-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h2 id="tables" className="text-2xl font-semibold">
            Tables
          </h2>
          <Field label="Subject">
            <Select value={subject} onChange={(e) => setSubject(e.target.value)}>
              {[all, ...new Set(gallery.map((d) => d.category))].map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
        </div>
        <ul key={subject} className="arrive-children mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {shown.map((item) => (
            <Card
              key={item.id}
              picture={<Sketch data={sketches[item.id]!} />}
              title={item.title}
              text={item.description}
              facts={`${item.category} · ${item.difficulty} · ${plural(item.rows, 'row')} × ${plural(Object.keys(item.dictionary).length, 'column')} · ${item.source ? 'Real data' : 'Invented for practice'}`}
            >
              <Button disabled={busy !== null} aria-label={`Open ${item.title}`} onClick={() => void start(item)}>
                Open
              </Button>
              <Button variant="secondary" aria-label={`Details of ${item.title}`} onClick={() => setExpanded(item)}>
                Details
              </Button>
            </Card>
          ))}
        </ul>
      </section>
      {expanded && (
        <Dialog title={expanded.title} onClose={() => setExpanded(null)} wide>
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 text-sm leading-relaxed">
            <DataTable label={`Columns of ${expanded.title}`} columns={['Column', 'Meaning']} rows={Object.entries(expanded.dictionary)} />
            <dl className="grid gap-x-8 gap-y-3 md:grid-cols-2">
              <div>
                <dt className="font-medium">Questions to investigate</dt>
                <dd>
                  <ul className="mt-1 list-disc pl-4 text-muted">
                    {expanded.questions.map((q) => (
                      <li key={q.question}>{q.question}</li>
                    ))}
                  </ul>
                </dd>
              </div>
              <div>
                <dt className="font-medium">Keep in mind</dt>
                <dd className="mt-1 text-muted">{expanded.caution}</dd>
              </div>
              <div>
                <dt className="font-medium">Source</dt>
                <dd className="mt-1 text-muted">{expanded.source ? `${expanded.source.name}. ${expanded.source.citation}` : 'Generated by a script in this project.'}</dd>
              </div>
              <div>
                <dt className="font-medium">Licence</dt>
                <dd className="mt-1 text-muted">{expanded.licence}</dd>
              </div>
            </dl>
            <Button
              className="justify-self-start"
              onClick={() => {
                setExpanded(null);
                void start(expanded);
              }}
            >
              Open this dataset
            </Button>
          </div>
        </Dialog>
      )}
      <section aria-labelledby="examples" className="mt-12">
        <h2 id="examples" className="text-2xl font-semibold">
          Worked examples
        </h2>
        <p className="mt-2 max-w-2xl leading-relaxed text-muted">Finished investigations to read, change and build on. Their tests are calculated again when you open them.</p>
        <ul className="arrive-children mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {examples.map((x) => (
            <li key={x.id} className="flex flex-col rounded-lg border border-line bg-surface p-5">
              <h3 className="font-display text-lg leading-snug font-semibold">{x.title}</h3>
              <p className="mt-1.5 mb-4 text-sm leading-relaxed text-muted">{x.description}</p>
              <Button
                variant="secondary"
                className="mt-auto translate-y-1 self-start"
                disabled={busy !== null}
                aria-label={`Open the example ${x.title}`}
                onClick={() => void openExample(x.id).then((id) => (id ? navigate({ to: '/project/$id/investigate', params: { id } }) : undefined))}
              >
                Open the example
              </Button>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}

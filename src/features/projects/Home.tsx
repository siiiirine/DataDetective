import { Link, useNavigate } from '@tanstack/react-router';
import { AudioLines, FileUp, FolderOpen, Images, Table2, Text, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { toAppError, type AppError } from '@/core/errors';
import type { Source } from '@/media/types';
import { useMediaImport } from '@/session/media';
import { useSession } from '@/session/session';
import { deleteProject, listProjects, type Project } from '@/storage/projects';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { bytes, count, plural } from '@/ui/format';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { Field } from './Field';
import { fromDrop, fromList, isMedia, nameOf } from './files';
import { ImportReview } from './ImportReview';
import { looksLikeTable, PasteDialog, pastedFile } from './PasteDialog';

const largeFile = 100_000_000;
const isProjectFile = (file: File) => /\.ddproject$/i.test(file.name);

export function Home() {
  const { progress: opening, error: openError, createFromFile, createFromProjectFile, cancel, clearError } = useSession();
  const media = useMediaImport();
  const navigate = useNavigate();
  const input = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [waiting, setWaiting] = useState<File | null>(null);
  const [pasting, setPasting] = useState(false);
  const [large, setLarge] = useState<File | null>(null);
  useEffect(() => clearError, [clearError]);
  const progress = opening ?? media.progress;
  const error = openError ?? media.error;

  const start = async (file: File, confirmed = false) => {
    setLarge(null);
    if (!confirmed && !isProjectFile(file) && file.size > largeFile) return setLarge(file);
    let id: string | null;
    if (isProjectFile(file) || waiting) {
      const result = waiting && !isProjectFile(file) ? await createFromProjectFile(waiting, file) : await createFromProjectFile(file);
      if (result.needsData) return setWaiting(file);
      id = result.id;
    } else id = await createFromFile(file);
    if (id) {
      setWaiting(null);
      await navigate({ to: '/project/$id/overview', params: { id } });
    }
  };
  const take = async (files: Source[]) => {
    if (!files.length) return;
    clearError();
    const only = files.length === 1 ? (files[0]!.blob as File) : null;
    const table = isMedia(files) ? await media.inspect(files, nameOf(files)) : only;
    if (table) await start(table);
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setOver(false);
    if (!progress) void fromDrop(event.dataTransfer).then(take);
  };
  // Cells or files pasted anywhere on this page open at once, unless something is being typed.
  const paste = useRef<(event: ClipboardEvent) => void>(() => undefined);
  useEffect(() => {
    paste.current = (event) => {
      if (progress || media.plan || (event.target as Element | null)?.closest?.('input, textarea, dialog')) return;
      const files = [...(event.clipboardData?.files ?? [])];
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (!files.length && !looksLikeTable(text)) return;
      event.preventDefault();
      clearError();
      // Copied cells may come with a picture of themselves; the cells are what counts.
      void (looksLikeTable(text) ? start(pastedFile(text)) : take(files.map((file) => ({ path: file.name, blob: file }))));
    };
  });
  useEffect(() => {
    const listen = (event: ClipboardEvent) => paste.current(event);
    addEventListener('paste', listen);
    return () => removeEventListener('paste', listen);
  }, []);
  const chosen = (event: ChangeEvent<HTMLInputElement>) => {
    const files = fromList(event.target.files ?? []);
    event.target.value = '';
    void take(files);
  };

  return (
    <div
      onDragOver={(event) => {
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={(event) => !event.currentTarget.contains(event.relatedTarget as Node | null) && setOver(false)}
      onDrop={drop}
      className="relative"
    >
      {over && (
        <div className="pointer-events-none fixed inset-3 z-40 grid place-items-center rounded-lg border-2 border-dashed border-ink bg-canvas/90">
          <p className="arrive font-display text-3xl font-semibold">Drop files or a folder anywhere</p>
        </div>
      )}
      {pasting && (
        <PasteDialog
          onClose={() => setPasting(false)}
          onOpen={(text) => {
            setPasting(false);
            clearError();
            void start(pastedFile(text));
          }}
        />
      )}
      {media.plan && <ImportReview onDone={(id) => void navigate({ to: '/project/$id/items', params: { id } })} />}
      <div className="grid items-center gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:py-6">
        <div className="arrive-children">
          <h1 className="text-5xl leading-[1.02] font-semibold sm:text-6xl">Investigate. Discover. Understand your data.</h1>
          <p className="mt-5 max-w-lg text-lg leading-relaxed text-muted">
            Open tables, images, signals or texts. See what they hold, what is wrong with them, and what is worth a closer look, before you analyse or train.
          </p>
          {progress ? (
            <div className="mt-8 max-w-md">
              <ProgressNotice progress={progress} />
              <Button variant="secondary" className="mt-4" onClick={opening ? cancel : media.cancel}>
                Cancel
              </Button>
            </div>
          ) : (
            <div className="mt-8">
              {waiting && <p className="mb-4 max-w-md text-sm">This project file does not contain its data. Choose the original dataset to continue.</p>}
              <div className="flex flex-wrap gap-3">
                <Button className="min-h-12 px-5 text-base" onClick={() => input.current?.click()}>
                  <FileUp size={18} aria-hidden />
                  {waiting ? 'Choose the original dataset' : 'Choose files'}
                </Button>
                {!waiting && (
                  <Button variant="secondary" className="min-h-12 px-5 text-base" onClick={() => folder.current?.click()}>
                    <FolderOpen size={18} aria-hidden />
                    Choose a folder
                  </Button>
                )}
              </div>
              <p className="mt-4 text-sm text-muted">
                Or drop them anywhere on this page. Copied cells from a spreadsheet can be{' '}
                <button type="button" className="text-ink underline underline-offset-4" onClick={() => setPasting(true)}>
                  pasted
                </button>{' '}
                too. No data at hand?{' '}
                <Link to="/datasets" className="text-ink underline underline-offset-4">
                  Try a sample dataset
                </Link>
              </p>
              <input ref={input} type="file" multiple aria-label="Dataset file" className="sr-only" tabIndex={-1} onChange={chosen} />
              <input ref={folder} type="file" multiple aria-label="Dataset folder" className="sr-only" tabIndex={-1} {...{ webkitdirectory: '' }} onChange={chosen} />
            </div>
          )}
          {large && (
            <div role="alert" className="mt-5 rounded-md border-l-2 border-warn bg-raised px-4 py-3 text-sm">
              <p>
                {large.name} is {bytes(large.size)}. A file this large may use several times that much memory and could make this tab run out.
              </p>
              <div className="mt-3 flex gap-2">
                <Button onClick={() => void start(large, true)}>Open it anyway</Button>
                <Button variant="secondary" onClick={() => setLarge(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}
          {error && (
            <div className="mt-5">
              <ErrorNotice error={error} />
            </div>
          )}
        </div>
        <Field />
      </div>
      <Kinds />
      <ProjectList />
    </div>
  );
}

const kinds = [
  { Icon: Table2, name: 'Tables', files: 'CSV, Excel, JSON, Parquet, SPSS', text: 'Clean, explore, test ideas, model and forecast.' },
  { Icon: Images, name: 'Images', files: 'PNG, JPEG, WebP, NumPy, zip or folder', text: 'Find copies across splits, doubtful labels and damaged files.' },
  { Icon: AudioLines, name: 'Signals', files: 'WAV, NumPy, CSV per signal', text: 'Check gaps, dead channels, lengths, and what to normalise by.' },
  { Icon: Text, name: 'Texts', files: 'Text files, or a column of a table', text: 'Compare lengths and labels, and find repeated entries.' },
];

function Kinds() {
  return (
    <ul aria-label="What you can open" className="arrive-children mt-10 grid border-y border-line sm:grid-cols-2 lg:grid-cols-4 lg:divide-x lg:divide-line">
      {kinds.map(({ Icon, name, files, text }) => (
        <li key={name} className="py-5 lg:px-5 lg:first:pl-0">
          <p className="flex items-center gap-2.5 font-display text-lg font-semibold">
            <Icon size={19} aria-hidden className="text-data" />
            {name}
          </p>
          <p className="mt-1.5 max-w-xs text-sm leading-relaxed">{text}</p>
          <p className="mt-1 text-xs text-muted">{files}</p>
        </li>
      ))}
    </ul>
  );
}

function ProjectList() {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const refresh = useCallback(() => {
    listProjects().then(setProjects, (problem: unknown) => setError(toAppError(problem)));
  }, []);
  useEffect(refresh, [refresh]);

  return (
    <section className="mt-12" aria-labelledby="projects">
      <h2 id="projects" className="text-2xl font-semibold">
        Projects in this browser
      </h2>
      {error && (
        <div className="mt-3">
          <ErrorNotice error={error} />
        </div>
      )}
      {!error && projects === null && <p className="mt-2 text-sm text-muted">Loading projects</p>}
      {projects?.length === 0 && (
        <div className="mt-2 grid gap-4 text-sm">
          <p className="text-muted">None yet. Each file you open is saved here, on this device only.</p>
          <div className="max-w-2xl">
            <p className="font-medium">New to this?</p>
            <ul className="mt-1.5 grid gap-1.5 leading-relaxed">
              <li>
                <Link to="/datasets" hash="examples" className="text-action underline underline-offset-4">
                  Read a worked example
                </Link>{' '}
                <span className="text-muted">to see what a finished investigation looks like.</span>
              </li>
              <li>
                <Link to="/challenges" className="text-action underline underline-offset-4">
                  Try a challenge
                </Link>{' '}
                <span className="text-muted">to learn one skill on practice data, with hints.</span>
              </li>
            </ul>
          </div>
        </div>
      )}
      {projects && projects.length > 0 && (
        <ul className="arrive-children mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {projects.map((project) => {
            const Icon = project.media ? { images: Images, signals: AudioLines, texts: Text }[project.media.kind] : Table2;
            return (
              <li key={project.id} className="group relative grid content-between gap-4 rounded-lg border border-line bg-surface p-5 transition-[border-color,box-shadow,translate] duration-200 hover:-translate-y-0.5 hover:border-muted hover:shadow-lift">
                <div className="min-w-0 pr-8">
                  <Link to="/project/$id" params={{ id: project.id }} className="font-display text-lg leading-snug font-semibold break-words after:absolute after:inset-0 after:rounded-lg">
                    {project.name}
                  </Link>
                  <p className="mt-1 text-sm text-muted">
                    {plural(project.rows, 'row')} × {plural(project.columns, 'column')} · {bytes(project.source.bytes)}
                    {project.applied > 0 && ` · ${plural(project.applied, 'change')}`}
                  </p>
                </div>
                <p className="flex items-center gap-2 text-sm text-muted">
                  <Icon size={16} aria-hidden />
                  <time dateTime={new Date(project.updatedAt).toISOString()}>{new Date(project.updatedAt).toLocaleDateString('en', { dateStyle: 'medium' })}</time>
                </p>
                {confirming === project.id ? (
                  <div className="arrive absolute inset-0 z-10 grid content-center gap-3 rounded-lg bg-surface p-5 text-sm">
                    <p>Delete the project and its data?</p>
                    <div className="flex gap-2">
                      <Button onClick={() => void deleteProject(project.id).then(refresh, (e: unknown) => setError(toAppError(e)))}>Delete</Button>
                      <Button variant="secondary" onClick={() => setConfirming(null)}>
                        Keep
                      </Button>
                    </div>
                  </div>
                ) : (
                  <button type="button" aria-label={`Delete ${project.name}`} className="absolute top-3.5 right-3.5 rounded-md p-2 text-muted hover:bg-raised hover:text-bad" onClick={() => setConfirming(project.id)}>
                    <Trash2 size={16} aria-hidden />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {projects && projects.length > 0 && (
        <p className="mt-3 text-xs text-muted">
          Clearing this browser&apos;s site data deletes projects. Export the {count(projects.length) === '1' ? 'one' : 'ones'} you want
          to keep.
        </p>
      )}
    </section>
  );
}

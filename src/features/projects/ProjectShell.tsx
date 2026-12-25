import { Link, Outlet, useLocation, useParams } from '@tanstack/react-router';
import { Brush, CalendarRange, Download, FileText, Fingerprint, LayoutDashboard, MessageCircleQuestion, Shapes, Table2, Telescope, Workflow, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSession } from '@/session/session';
import { stagesFor, type StagePath } from '@/session/stages';
import { asStartingPoint, exportProject, largestExportedMedia, loadProject } from '@/storage/projects';
import { Button } from '@/ui/Button';
import { download } from '@/ui/download';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { bytes, plural } from '@/ui/format';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useSlider } from '@/ui/useSlider';
import { DateQuestions } from './DateQuestions';
import { Guide } from './Guide';
import { ChallengePanel } from './ChallengePanel';
import { toAppError, type AppError } from '@/core/errors';

const icons: Record<StagePath, LucideIcon> = { overview: LayoutDashboard, items: Shapes, data: Table2, ask: MessageCircleQuestion, clean: Brush, explore: Telescope, investigate: Fingerprint, model: Workflow, time: CalendarRange, report: FileText };

export function ProjectShell() {
  const { id } = useParams({ from: '/project/$id' });
  const here = useLocation({ select: (l) => l.pathname });
  const { open, progress, error, saveError, load, cancel, rename } = useSession();
  useEffect(() => {
    void load(id);
  }, [id, load]);

  if (!open || open.project.id !== id) {
    return (
      <div className="mx-auto max-w-md py-16">
        {error ? (
          <>
            <ErrorNotice error={error} />
            <Link to="/" className="mt-4 inline-block text-action underline underline-offset-4">
              Go to your projects
            </Link>
          </>
        ) : progress ? (
          <>
            <ProgressNotice progress={progress} />
            <Button variant="secondary" className="mt-4" onClick={cancel}>
              Cancel
            </Button>
          </>
        ) : (
          <Button onClick={() => void load(id)}>Open the project</Button>
        )}
      </div>
    );
  }

  const { project, overview } = open;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-x-10 lg:grid-cols-[12rem_minmax(0,1fr)]">
      <Stages id={id} />
      <div className="min-w-0">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 flex-1 basis-72">
          <h1>
            <input
              key={project.name}
              aria-label="Project name"
              defaultValue={project.name}
              onBlur={(event) => void rename(event.target.value)}
              onKeyDown={(event) => event.key === 'Enter' && event.currentTarget.blur()}
              className="-ml-1.5 w-full truncate rounded border border-transparent bg-transparent px-1.5 font-display text-3xl font-semibold tracking-tight hover:border-line"
            />
          </h1>
          <p className="mt-1 text-sm text-muted">
            {plural(overview.rows, 'row')} × {plural(overview.columns.length, 'column')} · {bytes(overview.bytes)} in memory
          </p>
        </div>
        <ExportMenu />
      </div>
      {saveError && (
        <div className="mt-4 rounded-md border-l-2 border-warn bg-raised px-4 py-3 text-sm">
          This project is not saved in the browser. {saveError.message} Export it to keep your work.
        </div>
      )}
      {error && (
        <div className="mt-4">
          <ErrorNotice error={error} />
        </div>
      )}
      <Guide id={id} />
      {/\/(overview|data)$/.test(here) && <DateQuestions />}
      {project.challenge && <ChallengePanel key={project.id} />}
      <div className="mt-6" aria-busy={progress !== null}>
        <Outlet />
      </div>
      </div>
    </div>
  );
}

function Stages({ id }: { id: string }) {
  const project = useSession((s) => s.open!.project);
  const here = useLocation({ select: (l) => l.pathname });
  const box = useSlider<HTMLElement>(`${here}${project.media?.kind ?? ''}`, '.active');
  return (
    <nav
      ref={box}
      aria-label="Stages"
      className="frame-side sticky top-[3.6rem] z-20 -mx-5 flex gap-1 self-start overflow-x-auto border-b border-line bg-canvas px-5 py-2 max-lg:mb-6 max-md:top-[6.1rem] lg:mx-0 lg:grid lg:border-0 lg:px-0 lg:py-0"
    >
      <span aria-hidden className="slider rounded-md bg-action" />
      {stagesFor(project).map(({ path, name }) => {
        const Icon = icons[path];
        return (
          <Link
            key={path}
            to={`/project/$id/${path}`}
            params={{ id }}
            className="relative flex min-h-10 items-center gap-3 rounded-md px-3 text-sm font-medium text-muted hover:text-ink [&.active]:text-action-ink"
          >
            <Icon size={17} aria-hidden />
            {name}
          </Link>
        );
      })}
    </nav>
  );
}

function ExportMenu() {
  const { project, media } = useSession((s) => s.open!);
  const [error, setError] = useState<AppError | null>(null);
  const save = async (withData: boolean, content = project) => {
    try {
      const file = withData ? (await loadProject(project.id)).file : undefined;
      download(`${project.name}.ddproject`, exportProject(content, file, withData && media && media.size <= largestExportedMedia ? await media.arrayBuffer() : undefined), 'application/json');
      setError(null);
    } catch (problem) {
      setError(toAppError(problem));
    }
  };
  return (
    <details className="menu relative">
      <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-md border border-line bg-surface px-3.5 text-sm font-medium hover:border-muted hover:bg-raised">
        <Download size={16} aria-hidden /> Export project
      </summary>
      <div className="arrive absolute right-0 z-20 mt-2 grid w-80 gap-3 rounded-lg border border-line bg-surface p-4 text-sm shadow-lift max-sm:right-auto">
        <div>
          <Button variant="secondary" className="w-full" onClick={() => void save(false)}>
            Without the data
          </Button>
          <p className="mt-1.5 text-xs text-muted">
            Settings and changes only. Column names and values typed into operations are included.
          </p>
        </div>
        <div>
          <Button variant="secondary" className="w-full" onClick={() => void save(true)}>
            With the data
          </Button>
          <p className="mt-1.5 text-xs text-muted">Includes the whole original file. Share it only with people who may see it.{media && (media.size <= largestExportedMedia ? ' The previews are included, the original files are not.' : ' The previews are too large to include.')}</p>
        </div>
        <div>
          <Button variant="secondary" className="w-full" onClick={() => void save(false, asStartingPoint(project))}>
            As a starting point for others
          </Button>
          <p className="mt-1.5 text-xs text-muted">Questions and cleaning steps, without results, notes or data. Others open it with their own copy of the file.</p>
        </div>
        {error && <ErrorNotice error={error} />}
      </div>
    </details>
  );
}

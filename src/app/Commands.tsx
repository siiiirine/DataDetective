import { useNavigate } from '@tanstack/react-router';
import { Search } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { gallery } from '@/content/gallery';
import { useOpenSample } from '@/session/sample';
import { useSession } from '@/session/session';
import { learnViews, reportViews, stagesFor, type LearnView, type ReportView } from '@/session/stages';
import { listProjects, type Project } from '@/storage/projects';
import { useTheme } from '@/ui/theme';

interface Command {
  group: string;
  name: string;
  run: () => unknown;
}

/** Goes anywhere from the keyboard: Ctrl+K, or Cmd+K on a Mac. */
export function Commands() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const listen = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setOpen((o) => !o);
      }
    };
    addEventListener('keydown', listen);
    return () => removeEventListener('keydown', listen);
  }, []);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-keyshortcuts="Control+K Meta+K"
        className="ml-auto flex min-h-9 items-center gap-2 rounded-md border border-line px-2.5 text-sm text-muted hover:border-muted hover:text-ink sm:min-w-52"
      >
        <Search size={16} aria-hidden />
        <span className="max-sm:sr-only">
          Go to…
        </span>
        <kbd className="ml-auto rounded border border-line px-1.5 font-mono text-xs max-sm:hidden">
          Ctrl K
        </kbd>
      </button>
      {open && <Palette onClose={() => setOpen(false)} />}
    </>
  );
}

function Palette({ onClose }: { onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [text, setText] = useState('');
  const [at, setAt] = useState(0);
  const [projects, setProjects] = useState<Project[]>([]);
  const navigate = useNavigate();
  const openSample = useOpenSample();
  const project = useSession((s) => s.open?.project ?? null);
  const { theme, toggle } = useTheme();
  const id = useId();
  useEffect(() => {
    const dialog = box.current;
    dialog?.showModal();
    // Without saved projects the other commands still work.
    listProjects().then(setProjects, () => undefined);
    return () => dialog?.close();
  }, []);

  const commands: Command[] = [
    ...(project ? stagesFor(project).map(({ path, name }): Command => ({ group: project.name, name, run: () => navigate({ to: `/project/$id/${path}`, params: { id: project.id } }) })) : []),
    ...(project ? Object.entries(reportViews).slice(1).map(([view, name]): Command => ({ group: project.name, name: `Report: ${name}`, run: () => navigate({ to: '/project/$id/report', params: { id: project.id }, search: { view: view as ReportView } }) })) : []),
    { group: 'Go to', name: 'Projects', run: () => navigate({ to: '/' }) },
    { group: 'Go to', name: 'Sample datasets', run: () => navigate({ to: '/datasets' }) },
    { group: 'Go to', name: 'Challenges', run: () => navigate({ to: '/challenges' }) },
    ...Object.entries(learnViews).map(([view, name]): Command => ({ group: 'Learn', name, run: () => navigate({ to: '/learn', search: { view: view as LearnView } }) })),
    { group: 'Go to', name: 'Settings', run: () => navigate({ to: '/settings' }) },
    { group: 'Go to', name: 'System check', run: () => navigate({ to: '/system' }) },
    { group: 'Go to', name: `Use ${theme === 'dark' ? 'light' : 'dark'} theme`, run: () => toggle({ x: innerWidth / 2, y: 0 }) },
    ...projects.slice(0, 30).map((p): Command => ({ group: 'Your projects', name: p.name, run: () => navigate({ to: '/project/$id', params: { id: p.id } }) })),
    ...gallery.map((d): Command => ({ group: 'Open a sample', name: d.title, run: async () => { const opened = await openSample(d.id, true); if (opened) await navigate({ to: '/project/$id/overview', params: { id: opened } }); } })),
  ];
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = commands.filter((c) => words.every((w) => `${c.group} ${c.name}`.toLowerCase().includes(w))).slice(0, 60);
  const chosen = Math.min(at, shown.length - 1);
  const go = (command: Command | undefined) => {
    if (!command) return;
    onClose();
    void command.run();
  };
  const move = (next: number) => {
    const to = (next + shown.length) % shown.length;
    setAt(to);
    list.current?.querySelectorAll('[role="option"]')[to]?.scrollIntoView({ block: 'nearest' });
  };
  return (
    <dialog
      ref={box}
      aria-label="Search and go to"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => event.target === event.currentTarget && onClose()}
      className="mx-auto mt-[12vh] mb-auto w-[calc(100vw-2rem)] max-w-xl overflow-hidden rounded-lg border border-line bg-surface shadow-lift"
    >
      <div className="flex items-center gap-3 border-b border-line px-4">
        <Search size={18} aria-hidden className="shrink-0 text-muted" />
        <input
          role="combobox"
          aria-label="Search"
          aria-expanded
          aria-controls={`${id}-list`}
          aria-activedescendant={chosen >= 0 ? `${id}-${chosen}` : undefined}
          aria-autocomplete="list"
          value={text}
          placeholder="A stage, project or sample dataset"
          onChange={(event) => {
            setText(event.target.value);
            setAt(0);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') go(shown[chosen]);
            else if (event.key === 'ArrowDown' && shown.length) move(chosen + 1);
            else if (event.key === 'ArrowUp' && shown.length) move(chosen - 1);
            else return;
            event.preventDefault();
          }}
          className="min-h-14 w-full bg-transparent outline-none placeholder:text-muted"
        />
      </div>
      <ul ref={list} id={`${id}-list`} role="listbox" aria-label="Results" className="max-h-[50vh] overflow-auto p-2">
        {shown.map((command, i) => (
          <li
            key={`${command.group}:${command.name}:${i}`}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === chosen}
            onClick={() => go(command)}
            onMouseMove={() => i !== chosen && setAt(i)}
            className="flex cursor-pointer items-baseline justify-between gap-4 rounded-md px-3 py-2 text-sm aria-selected:bg-raised"
          >
            <span className="truncate">{command.name}</span>
            <span className="max-w-40 shrink-0 truncate text-xs text-muted">{command.group}</span>
          </li>
        ))}
      </ul>
      {shown.length === 0 && (
        <p role="status" className="px-5 pb-5 text-sm text-muted">
          Nothing matches “{text}”.
        </p>
      )}
    </dialog>
  );
}

import { useNavigate } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { challenges, type Challenge } from '@/content/challenges';
import { gallery } from '@/content/gallery';
import { useOpenSample } from '@/session/sample';
import { useSession } from '@/session/session';
import { listProjects, type Project } from '@/storage/projects';
import { Button } from '@/ui/Button';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { ProgressNotice } from '@/ui/ProgressNotice';

export function Challenges() {
  const { progress, error } = useSession();
  const [projects, setProjects] = useState<Project[]>([]);
  const open = useOpenSample();
  const navigate = useNavigate();
  // Without saved projects there is simply nothing to continue.
  useEffect(() => void listProjects().then(setProjects, () => setProjects([])), []);
  const attempts = (id: string) => projects.filter((p) => p.challenge?.id === id);
  const completed = challenges.filter((c) => attempts(c.id).some((p) => p.challenge?.completedAt));
  const go = (id: string | null) => id && navigate({ to: '/project/$id/data', params: { id } });
  const start = async (c: Challenge) => go(await open(c.dataset, false, c.title, { challenge: { id: c.id, answers: {}, completedAt: null } }));

  return (
    <>
      <h1 className="text-4xl font-semibold sm:text-5xl">Challenges</h1>
      <p className="mt-3 max-w-2xl leading-relaxed text-muted">
        Practical tasks with a checkable answer. What you do in the project is checked as you go, and each objective is explained once you reach it.
      </p>
      <p className="mt-6 text-sm" role="status">
        {completed.length} of {challenges.length} completed in this browser
      </p>
      {progress && (
        <div className="mt-6 max-w-md">
          <ProgressNotice progress={progress} />
        </div>
      )}
      {error && (
        <div className="mt-6">
          <ErrorNotice error={error} />
        </div>
      )}
      <div aria-hidden className="mt-2 flex max-w-md gap-1">
        {challenges.map((c) => (
          <span key={c.id} className={`h-1.5 flex-1 rounded-full ${completed.includes(c) ? 'bg-good' : 'bg-raised'}`} />
        ))}
      </div>
      <ul className="arrive-children mt-8 grid gap-4 md:grid-cols-2">
        {challenges.map((c) => {
          const last = attempts(c.id)[0];
          return (
            <li key={c.id} className="flex flex-col rounded-lg border border-line bg-surface p-5 sm:p-6">
              <div className="min-w-0 flex-1">
                <h2 className="text-xl font-semibold">
                  {c.title}
                  {completed.includes(c) && <span className="ml-3 text-sm font-normal text-good">Completed</span>}
                </h2>
                <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">{c.description}</p>
                <p className="mt-2 text-sm">
                  {c.skill} · {c.difficulty} · {c.objectives.length} objectives · {gallery.find((d) => d.id === c.dataset)!.title}
                </p>
              </div>
              <div className="mt-5 flex gap-2">
                {last && (
                  <Button aria-label={`Continue ${c.title}`} onClick={() => void go(last.id)}>
                    Continue
                  </Button>
                )}
                <Button variant={last ? 'secondary' : 'primary'} disabled={progress !== null} aria-label={`${last ? 'Start again' : 'Start'}: ${c.title}`} onClick={() => void start(c)}>
                  {last ? 'Start again' : 'Start'}
                </Button>
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

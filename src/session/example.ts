import { useCallback } from 'react';
import { examples } from '@/content/examples';
import type { Entry, Investigation } from '@/core/investigation';
import { dataWorker } from '@/workers/clients';
import { useOpenSample } from './sample';
import { useSession } from './session';

/** Opens a worked example as an ordinary project. Its tests are calculated now, from the data. */
export function useOpenExample() {
  const open = useOpenSample();
  return useCallback(
    async (id: string): Promise<string | null> => {
      const example = examples.find((e) => e.id === id)!;
      const holdout = example.holdout && { ...example.holdout, createdAt: Date.now() };
      const project = await open(example.dataset, false, example.title, { objective: example.objective, holdout });
      if (!project) return null;
      const now = Date.now();
      const investigations: Investigation[] = [];
      for (const [i, q] of example.questions.entries()) {
        const entries: Entry[] = [];
        const event = () => ({ id: crypto.randomUUID(), at: now + 1000 * (100 * i + entries.length) });
        for (const step of q.steps) {
          if ('note' in step) entries.push({ ...event(), type: 'note', text: step.note });
          else {
            const { finding, interpretation } = await dataWorker.call('analyse', { analysis: step.analysis, part: example.holdout && { ...example.holdout, use: step.use } });
            entries.push({ ...event(), type: 'test', analysis: step.analysis, finding, interpretation });
          }
        }
        entries.push({ ...event(), type: 'verdict', verdict: q.verdict, text: q.reason });
        investigations.push({ id: crypto.randomUUID(), createdAt: now, question: q.question, hypothesis: q.hypothesis, verdict: q.verdict, start: null, entries });
      }
      await useSession.getState().update((p) => ({ investigations, report: { ...p.report, conclusions: example.conclusions } }));
      return project;
    },
    [open],
  );
}

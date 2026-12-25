import { useCallback } from 'react';
import { gallery } from '@/content/gallery';
import { AppError } from '@/core/errors';
import type { Investigation } from '@/core/investigation';
import type { Project } from '@/storage/projects';
import { useSession, type Extra } from './session';

/** Opens a sample dataset as a new project, with its questions ready to investigate if wanted. */
export function useOpenSample() {
  const createFromFile = useSession((s) => s.createFromFile);
  return useCallback(
    async (id: string, withQuestions: boolean, name?: string, extra: Partial<Pick<Project, Extra>> = {}): Promise<string | null> => {
      const item = gallery.find((d) => d.id === id)!;
      const load = async () => {
        const response = await fetch(`${import.meta.env.BASE_URL}gallery/${id}.csv`);
        if (!response.ok) throw new AppError('internal', 'The sample dataset could not be read. Check the connection and try again.');
        return new File([await response.arrayBuffer()], `${id}.csv`);
      };
      const now = Date.now();
      const investigations: Investigation[] = item.questions.map((q) => ({ ...q, id: crypto.randomUUID(), createdAt: now, verdict: 'open', entries: [] }));
      return createFromFile(load, {
        name: name ?? item.title,
        objective: withQuestions ? item.description : '',
        investigations: withQuestions ? investigations : [],
        origin: item.source ? `${item.source.name}. ${item.source.citation} Licence: ${item.licence}.` : `Invented for practice by DataDetective. ${item.licence}.`,
        ...extra,
      });
    },
    [createFromFile],
  );
}

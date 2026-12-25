import { create } from 'zustand';
import { toAppError, type AppError } from '@/core/errors';
import type { Plan, TableUse } from '@/media/gather';
import type { Source } from '@/media/types';
import { loadProject } from '@/storage/projects';
import { mediaWorker } from '@/workers/clients';
import type { MediaResult } from '@/workers/contracts';
import type { Progress } from '@/workers/protocol';
import { useSession } from './session';

interface MediaImport {
  /** What was found, waiting for the go-ahead. */
  plan: Plan | null;
  name: string;
  progress: Progress | null;
  error: AppError | null;
  /** Looks at the files. Returns the file itself when it is an ordinary table. */
  inspect: (files: Source[], name: string) => Promise<File | null>;
  /** Measures the files that were looked at and opens the result as a project. */
  start: (reading: string, size: number, extra?: { name?: string; origin?: string; objective?: string }) => Promise<string | null>;
  /** Opens a sample at once, reading it in the most likely way. */
  sample: (file: () => Promise<Source>, extra: { name: string; origin: string; objective: string }) => Promise<string | null>;
  /** Does the same with the rows of the open project. */
  fromProject: (id: string, use: TableUse) => Promise<string | null>;
  cancel: () => void;
}

let controller: AbortController | null = null;

export const useMediaImport = create<MediaImport>((set, get) => {
  async function run<T>(label: string, job: (options: { signal: AbortSignal; onProgress: (p: Progress) => void }) => Promise<T>): Promise<T | null> {
    controller?.abort();
    const own = (controller = new AbortController());
    set({ progress: { label, fraction: null }, error: null });
    try {
      return await job({ signal: own.signal, onProgress: (progress) => controller === own && set({ progress }) });
    } catch (error) {
      const problem = toAppError(error);
      if (controller === own && problem.code !== 'cancelled') set({ error: problem });
      return null;
    } finally {
      if (controller === own) {
        controller = null;
        set({ progress: null });
      }
    }
  }
  const open = ({ csv, pack, labelled, summary }: MediaResult, name: string, extra: { origin?: string; objective?: string } = {}) => {
    // Labels such as 0 to 9 name things; they are not amounts.
    const types = { file: { kind: 'text' as const }, ...(labelled ? { label: { kind: 'category' as const } } : {}) };
    return useSession.getState().createFromFile(new File([csv], `${name}.csv`), { name, media: summary, settings: { types }, ...extra }, pack);
  };

  return {
    plan: null,
    name: '',
    progress: null,
    error: null,

    async inspect(files, name) {
      set({ plan: null, name });
      const found = await run('Looking at the files', (options) => mediaWorker.call('inspect', { files }, options));
      if (!found) return null;
      if (found.table) return new File([found.table.blob], found.table.name);
      set({ plan: found.plan });
      return null;
    },

    async start(reading, size, extra = {}) {
      // The worker still holds the chosen files.
      set({ plan: null });
      const result = await run('Measuring', (options) => mediaWorker.call('measure', { reading, size }, options));
      if (!result) return null;
      mediaWorker.dispose();
      return open(result, extra.name ?? get().name, extra);
    },

    async sample(file, extra) {
      const result = await run('Reading the files', async (options) => {
        const { plan } = await mediaWorker.call('inspect', { files: [await file()] }, options);
        return mediaWorker.call('measure', { reading: plan.readings[0]?.id ?? '', size: 128 }, options);
      });
      if (!result) return null;
      mediaWorker.dispose();
      return open(result, extra.name, extra);
    },

    async fromProject(id, use) {
      const result = await run('Measuring', async (options) => {
        const { project, file } = await loadProject(id);
        const { csv, ...rest } = await mediaWorker.call('fromTable', { fileName: project.source.fileName, buffer: file, settings: project.settings, use }, options);
        return { csv, ...rest, name: `${project.name}, ${rest.summary.kind}`.slice(0, 200) };
      });
      if (!result) return null;
      mediaWorker.dispose();
      return open(result, result.name);
    },

    cancel() {
      controller?.abort();
      set({ plan: null, progress: null, error: null });
    },
  };
});

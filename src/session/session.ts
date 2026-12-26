import { useMemo } from 'react';
import { create } from 'zustand';
import type { Part } from '@/core/investigation';
import { toAppError, type AppError } from '@/core/errors';
import type { ImportSettings } from '@/core/project';
import type { ImportReport } from '@/data/parse';
import type { Operation } from '@/operations/schema';
import { loadMedia, loadProject, projectSchema, readProjectFile, saveNewProject, sha256, updateProject, type Project } from '@/storage/projects';
import { dataWorker } from '@/workers/clients';
import type { Overview } from '@/workers/contracts';
import type { Progress } from '@/workers/protocol';

export interface OpenProject {
  project: Project;
  overview: Overview;
  report: ImportReport;
  /** Previews of the items, when the rows describe images, signals or texts. */
  media: Blob | null;
}

interface Session {
  open: OpenProject | null;
  /** What is happening now, if anything. */
  progress: Progress | null;
  error: AppError | null;
  /** Set when the browser refused to save; the work continues in memory. */
  saveError: AppError | null;
  /** Accepts a function for files that must first be fetched, so that failures are shown the same way. */
  createFromFile: (file: File | (() => Promise<File>), extra?: Partial<Pick<Project, Extra | 'name' | 'settings' | 'media'>>, media?: Blob) => Promise<string | null>;
  createFromProjectFile: (projectFile: File, dataFile?: File) => Promise<{ id: string | null; needsData: boolean }>;
  load: (id: string) => Promise<void>;
  changeSettings: (change: ImportSettings) => Promise<void>;
  /** Applies an operation, discarding any that were undone. Returns whether it worked. */
  commit: (operation: Operation) => Promise<boolean>;
  /** Undoes or redoes until the given number of operations is applied. */
  goTo: (applied: number) => Promise<void>;
  rename: (name: string) => Promise<void>;
  /** Saves changes to notes, investigations and similar, which do not affect the data. */
  update: (change: (project: Project) => Partial<Pick<Project, Extra>>) => Promise<void>;
  cancel: () => void;
  clearError: () => void;
}

/** The rows a screen may look at: when some are held back, only the others. */
export const usePart = (use: 'explore' | 'confirm' = 'explore'): Part => {
  const holdout = useSession((s) => s.open?.project.holdout ?? null);
  return useMemo(() => holdout && { seed: holdout.seed, share: holdout.share, use }, [holdout, use]);
};

export type Extra = 'objective' | 'descriptions' | 'origin' | 'holdout' | 'investigations' | 'experiments' | 'forecasts' | 'charts' | 'challenge' | 'report' | 'prepared';

let controller: AbortController | null = null;

export const useSession = create<Session>((set, get) => {
  /** Runs one job at a time and turns failures into state. Cancelling is not shown as an error. */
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

  async function persist(project: Project, file?: ArrayBuffer, media?: Blob) {
    try {
      if (file) {
        await saveNewProject(project, file, media);
        void (navigator.storage as StorageManager | undefined)?.persist?.().catch(() => false);
      } else await updateProject(project);
      set({ saveError: null });
    } catch (error) {
      set({ saveError: toAppError(error) });
    }
  }

  async function create(base: Omit<Project, 'id' | 'rows' | 'columns' | 'media' | Extra> & Partial<Pick<Project, Extra | 'media'>>, buffer: ArrayBuffer, media?: Blob): Promise<string | null> {
    return run('Opening the file', async (options) => {
      const { fileName, sha256: hash } = base.source;
      const result = await dataWorker.call(
        'open',
        { fileName, buffer, sha256: hash, settings: base.settings, operations: base.history.slice(0, base.applied) },
        options,
      );
      const project = projectSchema.parse({ ...base, id: crypto.randomUUID(), rows: result.overview.rows, columns: result.overview.columns.length, descriptions: { ...result.report.descriptions, ...base.descriptions } });
      set({ open: { project, ...result, media: media ?? null } });
      await persist(project, buffer, media);
      return project.id;
    });
  }

  async function replay(history: Operation[], applied: number): Promise<boolean> {
    const open = get().open;
    if (!open) return false;
    const done = await run('Applying changes', async (options) => {
      const overview = await dataWorker.call('apply', { operations: history.slice(0, applied) }, options);
      const project = { ...open.project, history, applied, updatedAt: Date.now(), rows: overview.rows, columns: overview.columns.length };
      set({ open: { ...open, project, overview } });
      await persist(project);
      return true;
    });
    return done === true;
  }

  return {
    open: null,
    progress: null,
    error: null,
    saveError: null,

    async createFromFile(input, extra = {}, media) {
      set({ progress: { label: 'Reading the file', fraction: null }, error: null });
      try {
        const file = typeof input === 'function' ? await input() : input;
        const buffer = await file.arrayBuffer();
        const now = Date.now();
        return await create(
          {
            name: file.name.replace(/\.[^.]+$/, '').slice(0, 200) || 'Untitled',
            createdAt: now,
            updatedAt: now,
            source: { fileName: file.name.slice(-300), bytes: buffer.byteLength, sha256: await sha256(buffer) },
            settings: {},
            history: [],
            applied: 0,
            ...extra,
          },
          buffer,
          media,
        );
      } catch (error) {
        set({ error: toAppError(error), progress: null });
        return null;
      }
    },

    async createFromProjectFile(projectFile, dataFile) {
      try {
        const { project, data, media } = await readProjectFile(await projectFile.text());
        const buffer = data ?? (await dataFile?.arrayBuffer());
        if (!buffer) return { id: null, needsData: true };
        if ((await sha256(buffer)) !== project.source.sha256) {
          throw new Error(`That is not the file this project was made from. It needs "${project.source.fileName}", unchanged.`);
        }
        return { id: await create({ ...project, updatedAt: Date.now() }, buffer, media), needsData: false };
      } catch (error) {
        set({ error: toAppError(error), progress: null });
        return { id: null, needsData: false };
      }
    },

    async load(id) {
      if (get().open?.project.id === id) return;
      set({ open: null });
      await run('Opening the project', async (options) => {
        const { project, file } = await loadProject(id);
        const result = await dataWorker.call(
          'open',
          {
            fileName: project.source.fileName,
            buffer: file,
            sha256: project.source.sha256,
            settings: project.settings,
            operations: project.history.slice(0, project.applied),
          },
          options,
        );
        const media = project.media ? await loadMedia(id) : null;
        set({ open: { project, ...result, media }, saveError: null });
      });
    },

    async changeSettings(change) {
      const open = get().open;
      if (!open) return;
      const settings = { ...open.project.settings, ...change };
      await run('Reading the file again', async (options) => {
        const operations = open.project.history.slice(0, open.project.applied);
        const result = await dataWorker.call('reimport', { settings, operations }, options);
        const project = { ...open.project, settings, updatedAt: Date.now(), rows: result.overview.rows, columns: result.overview.columns.length };
        set({ open: { ...open, project, ...result } });
        await persist(project);
      });
    },

    async commit(operation) {
      const project = get().open?.project;
      if (!project) return false;
      const history = [...project.history.slice(0, project.applied), operation];
      return replay(history, history.length);
    },

    async goTo(applied) {
      const project = get().open?.project;
      if (project && applied >= 0 && applied <= project.history.length) await replay(project.history, applied);
    },

    async rename(name) {
      const open = get().open;
      const trimmed = name.trim().slice(0, 200);
      if (!open || !trimmed) return;
      const project = { ...open.project, name: trimmed, updatedAt: Date.now() };
      set({ open: { ...open, project } });
      await persist(project);
    },

    async update(change) {
      const open = get().open;
      if (!open) return;
      const project = { ...open.project, ...change(open.project), updatedAt: Date.now() };
      set({ open: { ...open, project } });
      await persist(project);
    },

    cancel: () => controller?.abort(),
    clearError: () => set({ error: null }),
  };
});

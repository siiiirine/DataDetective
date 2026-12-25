import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { z } from '@/core/zod';
import { AppError } from '@/core/errors';
import { importSettingsSchema } from '@/core/project';
import { holdoutSchema, investigationSchema } from '@/core/investigation';
import { experimentSchema } from '@/core/modelling';
import { forecastSchema } from '@/core/series';
import { chartSpecSchema } from '@/engine/chart';
import { readPack } from '@/media/pack';
import { mediaSummarySchema, preparedSchema } from '@/media/types';
import { historySchema } from '@/operations/schema';

export const projectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(200),
  createdAt: z.number(),
  updatedAt: z.number(),
  source: z.object({ fileName: z.string().max(300), bytes: z.number().nonnegative(), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  rows: z.number().int().nonnegative(),
  columns: z.number().int().nonnegative(),
  settings: importSettingsSchema,
  /** All recorded operations. Those from "applied" onwards have been undone and can be redone. */
  history: historySchema,
  applied: z.number().int().nonnegative(),
  /** Later additions have defaults, so projects saved by earlier versions still open. */
  objective: z.string().max(2000).default(''),
  /** Where the data came from and its licence, when known. */
  origin: z.string().max(1000).default(''),
  /** What each column means and its unit, in the user's words. */
  descriptions: z.record(z.string(), z.string().max(500)).default({}),
  holdout: holdoutSchema.nullable().default(null),
  investigations: z.array(investigationSchema).max(200).default([]),
  experiments: z.array(experimentSchema).max(200).default([]),
  forecasts: z.array(forecastSchema).max(100).default([]),
  /** Charts kept for comparison and for the report. */
  charts: z.array(z.object({ id: z.string(), spec: chartSpecSchema })).max(24).default([]),
  /** Set when the rows were measured from images, signals or texts. Their previews are stored beside the project. */
  media: mediaSummarySchema.nullable().default(null),
  prepared: preparedSchema.default({ out: [], labels: {}, split: null }),
  /** The practice challenge this project belongs to, with the answers given so far. */
  challenge: z.object({ id: z.string(), answers: z.record(z.string(), z.string().max(500)), completedAt: z.number().nullable() }).nullable().default(null),
  report: z
    .object({ author: z.string().max(200).default(''), conclusions: z.string().max(10_000).default(''), hidden: z.array(z.string()).default([]) })
    .default({ author: '', conclusions: '', hidden: [] }),
});
export type Project = z.infer<typeof projectSchema>;

interface Schema extends DBSchema {
  projects: { key: string; value: Project };
  files: { key: string; value: ArrayBuffer };
  /** Previews of images, signals and texts. */
  media: { key: string; value: ArrayBuffer };
}

let connection: Promise<IDBPDatabase<Schema>> | null = null;
function database(): Promise<IDBPDatabase<Schema>> {
  connection ??= openDB<Schema>('datadetective', 2, {
    upgrade(db, from) {
      if (from < 1) {
        db.createObjectStore('projects', { keyPath: 'id' });
        db.createObjectStore('files');
      }
      if (from < 2) db.createObjectStore('media');
    },
    // Lets a newer version of the app, open in another tab, update the storage.
    blocking: (_from, _to, event) => (event.target as IDBDatabase).close(),
    terminated: () => (connection = null),
  }).catch((error: unknown) => {
    connection = null;
    throw new AppError('unsupported', 'This browser does not allow saving, possibly because of private browsing.', { cause: error });
  });
  return connection;
}

export async function listProjects(): Promise<Project[]> {
  const stored = await (await database()).getAll('projects');
  // A record written by an incompatible version is skipped rather than breaking the whole list.
  return stored.flatMap((item) => projectSchema.safeParse(item).data ?? []).sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function loadProject(id: string): Promise<{ project: Project; file: ArrayBuffer }> {
  const db = await database();
  const [stored, file] = await Promise.all([db.get('projects', id), db.get('files', id)]);
  const project = projectSchema.safeParse(stored);
  if (!project.success || !file) throw new AppError('invalid-input', 'This project is not saved in this browser.');
  return { project: project.data, file };
}

/** Null when the project has no previews, for example because it was exported without them. */
export async function loadMedia(id: string): Promise<Blob | null> {
  const stored = await (await database()).get('media', id);
  return stored ? new Blob([stored]) : null;
}

export async function saveNewProject(project: Project, file: ArrayBuffer, media?: Blob): Promise<void> {
  const previews = await media?.arrayBuffer();
  const db = await database();
  try {
    const tx = db.transaction(['projects', 'files', 'media'], 'readwrite');
    await Promise.all([tx.objectStore('projects').put(project), tx.objectStore('files').put(file, project.id), previews && tx.objectStore('media').put(previews, project.id), tx.done]);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'QuotaExceededError') {
      throw new AppError('resource-limit', 'There is not enough browser storage to save this file.', { cause: error });
    }
    throw error;
  }
}

export async function updateProject(project: Project): Promise<void> {
  await (await database()).put('projects', project);
}

export async function deleteProject(id: string): Promise<void> {
  const tx = (await database()).transaction(['projects', 'files', 'media'], 'readwrite');
  await Promise.all([tx.objectStore('projects').delete(id), tx.objectStore('files').delete(id), tx.objectStore('media').delete(id), tx.done]);
}

/* Project files: the recipe, and the data only when the user asks for it. */

const projectFileSchema = z.object({
  format: z.literal('datadetective-project'),
  version: z.literal(1),
  project: projectSchema.omit({ id: true }),
  data: z.base64().optional(),
  media: z.base64().optional(),
});

/** Larger previews would make a project file that browsers cannot open again. */
export const largestExportedMedia = 150_000_000;

export function exportProject(project: Project, file?: ArrayBuffer, media?: ArrayBuffer): string {
  return JSON.stringify({ format: 'datadetective-project', version: 1, project: { ...project, id: undefined }, ...(file ? { data: toBase64(file) } : {}), ...(media ? { media: toBase64(media) } : {}) }, null, 1);
}

/** The questions and steps without any result, note or conclusion, for others to work through themselves. */
export function asStartingPoint(project: Project): Project {
  return {
    ...project,
    investigations: project.investigations.map((i) => ({ ...i, verdict: 'open', start: i.start ?? i.entries.find((e) => e.type === 'test')?.analysis ?? null, entries: [] })),
    experiments: [],
    forecasts: [],
    challenge: null,
    report: { author: '', conclusions: '', hidden: [] },
  };
}

export async function readProjectFile(text: string): Promise<{ project: Omit<Project, 'id'>; data?: ArrayBuffer; media?: Blob }> {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new AppError('invalid-input', 'This is not a DataDetective project file.');
  }
  const parsed = projectFileSchema.safeParse(json);
  if (!parsed.success) throw new AppError('invalid-input', 'This project file is damaged or was made by a different version.');
  const { project, data, media } = parsed.data;
  if (project.applied > project.history.length) throw new AppError('invalid-input', 'This project file is damaged.');
  if (data === undefined) return { project };
  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0)).buffer;
  if ((await sha256(bytes)) !== project.source.sha256) throw new AppError('invalid-input', 'The data inside this project file was altered.');
  if (media === undefined) return { project, data: bytes };
  const previews = new Blob([Uint8Array.from(atob(media), (c) => c.charCodeAt(0))]);
  await readPack(previews);
  return { project, data: bytes, media: previews };
}

export async function sha256(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function toBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
  return btoa(parts.join(''));
}

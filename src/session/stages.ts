import type { Project } from '@/storage/projects';

export const itemNames = { images: 'Images', signals: 'Signals', texts: 'Texts' } as const;
const common = [
  { path: 'overview', name: 'Overview' },
  { path: 'data', name: 'Data' },
  { path: 'ask', name: 'Ask' },
  { path: 'clean', name: 'Clean' },
  { path: 'explore', name: 'Explore' },
  { path: 'investigate', name: 'Investigate' },
  { path: 'model', name: 'Model' },
  { path: 'time', name: 'Time' },
  { path: 'report', name: 'Report' },
] as const;
export type StagePath = (typeof common)[number]['path'] | 'items';

/** The stages of a project. Images, signals and texts come first when there are any. */
export const stagesFor = (project: Pick<Project, 'media'>): { path: StagePath; name: string }[] => (project.media ? [{ path: 'items', name: itemNames[project.media.kind] }, ...common] : [...common]);

export const reportViews = { report: 'Report', slides: 'Slides', writeup: 'Write-up', python: 'Python', timeline: 'Timeline' };
export type ReportView = keyof typeof reportViews;
export const isReportView = (value: unknown): value is ReportView => typeof value === 'string' && Object.hasOwn(reportViews, value);

export const learnViews = { size: 'How many do I need?', test: 'Which test fits?', words: 'Words explained' };
export type LearnView = keyof typeof learnViews;
export const isLearnView = (value: unknown): value is LearnView => typeof value === 'string' && Object.hasOwn(learnViews, value);

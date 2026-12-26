import type { Analysis, Part } from '@/core/investigation';
import type { ModelTable } from '@/core/modelling';
import type { Series, SeriesRequest } from '@/core/series';
import type { ImportSettings } from '@/core/project';
import type { Column } from '@/data/column';
import type { Combination, Combined, CombinedFile } from '@/data/combine';
import type { ImportReport } from '@/data/parse';
import type { ViewRequest } from '@/data/view';
import type { Alternative, AnalysisResult } from '@/engine/analyse';
import type { ChartData, ChartSpec } from '@/engine/chart';
import type { Exploration } from '@/engine/explore';
import type { TableRequest } from '@/engine/modelTable';
import type { Figure, FigureRequest } from '@/engine/figure';
import type { Pivot, PivotRequest } from '@/engine/pivot';
import type { ColumnProfile } from '@/engine/profile';
import type { QualityReport } from '@/engine/quality';
import type { Plan, TableUse } from '@/media/gather';
import type { MediaSummary, Source } from '@/media/types';
import type { ColumnChange, Preview, Totals } from '@/operations/preview';
import type { Operation } from '@/operations/schema';

export interface StoreBenchmark {
  rows: number;
  columns: number;
  bytes: number;
  buildMs: number;
  summariseMs: number;
  filterMs: number;
  sortMs: number;
}

export interface Overview {
  /** Identifies the source file, import settings and operations that produced this dataset. */
  version: string;
  rows: number;
  bytes: number;
  /** "levels" lists the labels from lowest to highest, when they have an order. */
  columns: { name: string; kind: Column['kind']; levels?: string[] }[];
}

export interface TablePage {
  total: number;
  rows: { id: number; cells: (string | null)[]; unreadable: Record<number, string> }[];
}

export type DataContract = {
  benchmark: { input: { rows: number; seed: number }; output: StoreBenchmark };
  open: {
    input: { fileName: string; buffer: ArrayBuffer; sha256: string; settings: ImportSettings; operations: Operation[] };
    output: { overview: Overview; report: ImportReport };
  };
  /** Reads the open file again with other settings, keeping the current state if that fails. */
  reimport: { input: { settings: ImportSettings; operations: Operation[] }; output: { overview: Overview; report: ImportReport } };
  page: { input: { view: ViewRequest; columns: string[]; offset: number; limit: number }; output: TablePage };
  profile: { input: null; output: ColumnProfile[] };
  /** Replays the given operations on the original data and makes the result current. */
  apply: { input: { operations: Operation[] }; output: Overview };
  preview: { input: { operation: Operation }; output: Preview };
  quality: { input: null; output: QualityReport };
  totals: { input: null; output: { original: Totals; current: Totals } };
  compare: { input: null; output: ColumnChange[] };
  /** The seed only matters when the dataset is large enough to be sampled. */
  explore: { input: { seed: number; part: Part; sampleSize: number; maxColumns: number }; output: Exploration };
  chart: { input: { spec: ChartSpec; part: Part }; output: ChartData };
  analyse: { input: { analysis: Analysis; part: Part }; output: AnalysisResult };
  alternatives: { input: { outcome: string; factor: string; candidates: string[]; part: Part }; output: Alternative[] };
  figure: { input: { request: FigureRequest; part: Part }; output: Figure };
  pivot: { input: { request: PivotRequest; part: Part }; output: Pivot };
  /** Reads a second table and keeps it beside the open one, to be combined with it. */
  second: { input: { fileName: string; buffer: ArrayBuffer; settings: ImportSettings; operations: Operation[] }; output: { rows: number; columns: { name: string; kind: Column['kind'] }[]; keys: { left: string; right: string }[] } };
  previewCombination: { input: { how: Combination; names: [string, string] }; output: Combined };
  combine: { input: { how: Combination; names: [string, string] }; output: CombinedFile };
  original: { input: null; output: { name: string; kind: Column['kind'] }[] };
  series: { input: { request: SeriesRequest; part: Part }; output: Series };
  modelTable: { input: { request: TableRequest; part: Part }; output: ModelTable };
  /** Distinct labels of a category, most frequent first. */
  labels: { input: { column: string }; output: string[] };
  exportCsv: { input: { protect: boolean }; output: string };
};

export interface PythonCheck {
  python: string;
  scikitLearn: string;
  /** Largest absolute error against a regression whose exact answer is known. */
  regressionError: number;
  crossValidatedAccuracy: number;
  loadMs: number;
  runMs: number;
}
/** The only Python functions the interface may call. Arguments are data, never code. */
export const pythonFunctions = {
  model: ['ready', 'prepare', 'sizes', 'evaluate', 'explain', 'predict', 'sensitivity', 'inputs', 'row', 'features', 'test', 'groups'],
  series: ['describe', 'compare', 'forecast'],
} as const;
export type PythonModule = keyof typeof pythonFunctions;

export type PythonContract = {
  check: { input: { seed: number }; output: PythonCheck };
  /** Returns the JSON text the function produced. */
  call: { input: { module: PythonModule; name: string; args: unknown[]; label: string }; output: unknown };
};

export interface MediaResult {
  /** One row per item, which becomes the dataset of the project. */
  csv: string;
  pack: Blob;
  labelled: boolean;
  summary: MediaSummary;
}
/** Turns images, signals and texts into a table and previews. */
export type MediaContract = {
  inspect: { input: { files: Source[] }; output: { plan: Plan; table: { name: string; blob: Blob } | null } };
  measure: { input: { reading: string; size: number }; output: MediaResult };
  fromTable: { input: { fileName: string; buffer: ArrayBuffer; settings: ImportSettings; use: TableUse }; output: MediaResult };
};

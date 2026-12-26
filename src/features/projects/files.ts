import type { Source } from '@/media/types';

/** Files chosen in a folder keep their path inside it. */
export const fromList = (list: FileList | File[]): Source[] => Array.from(list, (blob) => ({ path: blob.webkitRelativePath || blob.name, blob }));

/** All dropped files, including those inside dropped folders. */
export async function fromDrop(data: DataTransfer): Promise<Source[]> {
  // The entries must be taken before the first wait, because the browser clears them afterwards.
  const entries = Array.from(data.items, (item) => (item.kind === 'file' ? item.webkitGetAsEntry() : null)).filter((e) => e !== null);
  if (!entries.length) return fromList(data.files);
  const sources: Source[] = [];
  const walk = async (entry: FileSystemEntry, path: string): Promise<void> => {
    if (entry.isFile) {
      const blob = await new Promise<File>((resolve, reject) => (entry as FileSystemFileEntry).file(resolve, reject));
      sources.push({ path: path + entry.name, blob });
      return;
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      // Browsers hand out large folders in parts.
      const part = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
      if (!part.length) return;
      for (const inner of part) await walk(inner, `${path}${entry.name}/`);
    }
  };
  for (const entry of entries) await walk(entry, '');
  return sources;
}

const single = /\.(csv|tsv|txt|xlsx|xlsm|xls|json|jsonl|ndjson|parquet|ddproject|sav|zsav|por|dta|sas7bdat|xpt|rds|rdata|pdf|docx?|pptx?|odt|odp|ods|numbers|pages)$/i;
const media = /\.(zip|npz|npy|wav|png|jpe?g|gif|webp|bmp|avif|tiff?|heic|svg|ico)$/i;
/** Tables open directly. Everything else is looked at first. */
export const isMedia = (files: Source[]) => files.length > 1 || (!single.test(files[0]!.path) && media.test(files[0]!.path));

/** A name for the project: the folder or archive, or the first file. */
export function nameOf(files: Source[]): string {
  const [first] = files[0]!.path.split('/');
  return (files[0]!.path.includes('/') ? first! : first!.replace(/\.[^.]+$/, '')).slice(0, 200) || 'Untitled';
}

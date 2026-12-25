import type { Part } from '@/core/investigation';
import { seededRandom } from '@/core/random';
import { selectRows, type Dataset } from '@/data/column';

/** Decided from each row's position in the original file, so cleaning never moves a row between parts. */
export const heldBack = (rowId: number, seed: number, share: number) => seededRandom(Math.imul(seed + 1, 0x9e3779b1) ^ Math.imul(rowId + 1, 0x85ebca6b))() < share;

export function takePart(data: Dataset, part: Part): Dataset {
  if (!part) return data;
  const wanted = part.use === 'confirm';
  return selectRows(data, Uint32Array.from(data.rowIds.keys()).filter((row) => heldBack(data.rowIds[row]!, part.seed, part.share) === wanted));
}

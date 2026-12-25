import { cellText, type Dataset } from './column';

export const quote = (text: string) => (/[",\n\r]|^\s|\s$/.test(text) ? `"${text.replaceAll('"', '""')}"` : text);

/** Text that a spreadsheet would run as a formula. Plain numbers such as -5 are left alone. */
const risky = (text: string) => /^[=+\-@\t\r]/.test(text) && !/^[+-]?[\d.]+(e[+-]?\d+)?$/i.test(text);

/**
 * Unreadable cells are written with their original text, so exporting loses nothing.
 * "protect" puts an apostrophe before formula-like text, which changes those cells.
 */
export function toCsv(data: Dataset, protect: boolean): string {
  const safe = (text: string) => quote(protect && risky(text) ? `'${text}` : text);
  const texts = data.columns.map((c) => new Map(Array.from(c.unreadable?.rows ?? [], (row, i) => [row, c.unreadable!.texts[i]!])));
  const lines = [data.columns.map((c) => safe(c.name)).join(',')];
  for (let row = 0; row < data.rowCount; row++) {
    const cells = data.columns.map((column, i) => safe(cellText(column, row) ?? texts[i]!.get(row) ?? ''));
    // A lone empty cell would look like a blank line.
    lines.push(cells.length === 1 && cells[0] === '' ? '""' : cells.join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

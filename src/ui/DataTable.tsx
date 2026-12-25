import { number } from './format';

/** A small table of results. Numbers are aligned and rounded for reading. */
export function DataTable({ label, columns, rows, empty = 'Not defined' }: { label: string; columns: string[]; rows: (string | number | null)[][]; empty?: string }) {
  return (
    <div role="region" aria-label={label} tabIndex={0} className="max-h-96 overflow-auto rounded border border-line text-sm">
      <table className="w-full text-left">
        <thead className="sticky top-0 bg-raised">
          <tr>
            {columns.map((name, i) =>
              name === '' ? (
                <td key={i} />
              ) : (
                <th key={i} scope="col" className="px-3 py-1.5 font-medium whitespace-nowrap">
                  {name}
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-line">
              {row.map((cell, j) => (
                <td key={j} className={`px-3 py-1.5 ${typeof cell === 'number' ? 'font-mono whitespace-nowrap tabular-nums' : ''}`}>
                  {cell === null ? <span className="text-muted">{empty}</span> : typeof cell === 'number' ? number(cell) : cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

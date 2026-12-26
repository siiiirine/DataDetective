import { useState } from 'react';
import { defaultMissingTokens } from '@/core/project';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { Field, Select, TextInput } from '@/ui/form';
import { plural } from '@/ui/format';

const encodings = ['utf-8', 'windows-1252', 'iso-8859-2', 'windows-1251', 'utf-16le', 'utf-16be', 'shift_jis', 'gb18030', 'euc-kr'];
const delimiterNames: Record<string, string> = { ',': 'Comma', ';': 'Semicolon', '\t': 'Tab', '|': 'Vertical bar' };

export function ImportPanel() {
  const { open, progress, changeSettings } = useSession();
  const { report, project } = open!;
  const tokens = Object.entries(report.inferences).flatMap(([column, i]) => i.missingTokens.map((t) => ({ column, ...t })));
  const [missing, setMissing] = useState((project.settings.missingTokens ?? defaultMissingTokens).join(', '));
  const busy = progress !== null;
  const issues = report.malformedCount;

  return (
    <details className="rounded-lg border border-line bg-surface" open={issues > 0}>
      <summary className="cursor-pointer px-5 py-3 text-sm">
        <span className="font-medium">How the file was read</span>
        <span className="ml-3 text-muted">
          {report.format === 'sav' ? 'SPSS' : report.format.toUpperCase()}
          {report.encoding && `, ${report.encoding}`}
          {report.sheet && `, sheet "${report.sheet}"`}
          {issues > 0 ? `, ${plural(issues, 'malformed record')}` : ', no malformed records'}
        </span>
      </summary>
      <div className="grid gap-5 border-t border-line p-5 text-sm">
        <div className="flex flex-wrap items-end gap-4">
          {report.sheets && report.sheets.length > 1 && (
            <Field label="Sheet">
              <Select value={report.sheet} disabled={busy} onChange={(e) => void changeSettings({ sheet: e.target.value, types: {} })}>
                {report.sheets.map((sheet) => (
                  <option key={sheet}>{sheet}</option>
                ))}
              </Select>
            </Field>
          )}
          {report.delimiter && (
            <Field label="Separator">
              <Select value={report.delimiter} disabled={busy} onChange={(e) => void changeSettings({ delimiter: e.target.value })}>
                {Object.entries(delimiterNames).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          {report.encoding && (
            <Field label="Text encoding">
              <Select value={report.encoding} disabled={busy} onChange={(e) => void changeSettings({ encoding: e.target.value })}>
                {[...new Set([report.encoding, ...encodings])].map((encoding) => (
                  <option key={encoding}>{encoding}</option>
                ))}
              </Select>
            </Field>
          )}
          {report.header !== undefined && (
            <Field label="First row">
              <Select
                value={report.header ? 'names' : 'data'}
                disabled={busy}
                onChange={(e) => void changeSettings({ header: e.target.value === 'names' })}
              >
                <option value="names">Column names</option>
                <option value="data">Data</option>
              </Select>
            </Field>
          )}
          {report.skip !== undefined && (
            <Field label="Rows above the table">
              <TextInput type="number" min={0} max={1000} className="w-24" disabled={busy} value={report.skip} onChange={(e) => e.target.value !== '' && void changeSettings({ skip: Math.min(1000, Math.max(0, Math.round(e.target.valueAsNumber))) })} />
            </Field>
          )}
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void changeSettings({ missingTokens: missing.split(',').map((t) => t.trim()).filter(Boolean) });
            }}
          >
            <Field label="Texts that mean “missing”">
              <TextInput value={missing} onChange={(e) => setMissing(e.target.value)} className="w-72 max-w-full" />
            </Field>
            <Button type="submit" variant="secondary" disabled={busy}>
              Apply
            </Button>
          </form>
        </div>
        {(report.notices.length > 0 || tokens.length > 0) && (
          <ul className="grid list-disc gap-1 pl-5 text-muted">
            {report.notices.map((notice) => (
              <li key={notice}>{notice}</li>
            ))}
            {tokens.slice(0, 20).map(({ column, text, count }) => (
              <li key={`${column} ${text}`}>
                {plural(count, 'cell')} reading “{text}” in {column} {count === 1 ? 'is' : 'are'} treated as missing.
              </li>
            ))}
            {tokens.length > 20 && <li>{tokens.length - 20} more columns or texts are treated as missing.</li>}
          </ul>
        )}
        {issues > 0 && (
          <div>
            <h2 className="font-medium">Malformed records</h2>
            <p className="mt-1 text-muted">
              Nothing was discarded without being listed.
              {issues > report.malformed.length && ` The first ${report.malformed.length} are shown.`}
            </p>
            <div className="mt-2 max-h-64 overflow-auto rounded border border-line" tabIndex={0} role="region" aria-label="Malformed records">
              <table className="w-full text-left">
                <thead className="sticky top-0 bg-raised">
                  <tr>
                    <th className="px-3 py-1.5 font-medium">Record</th>
                    <th className="px-3 py-1.5 font-medium">Problem</th>
                    <th className="px-3 py-1.5 font-medium">Content</th>
                  </tr>
                </thead>
                <tbody>
                  {report.malformed.map((item, i) => (
                    <tr key={i} className="border-t border-line align-top">
                      <td className="px-3 py-1.5 font-mono">{item.record}</td>
                      <td className="px-3 py-1.5">{item.problem}</td>
                      <td className="max-w-md truncate px-3 py-1.5 font-mono text-muted">{item.content}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </details>
  );
}

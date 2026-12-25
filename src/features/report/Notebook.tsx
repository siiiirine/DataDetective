import { FileDown } from 'lucide-react';
import { useMemo, useState } from 'react';
import { buildNotebook, notebookFile } from '@/engine/notebook';
import { useSession } from '@/session/session';
import { Button } from '@/ui/Button';
import { CopyButton } from '@/ui/CopyButton';
import { download } from '@/ui/download';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Panel } from '@/ui/Panel';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';
import { version as appVersion } from '../../../package.json';

/** The project as Python code. It is written here and run by the user, never by this app. */
export function Notebook() {
  const { project, overview, report } = useSession((s) => s.open!);
  const original = useQuery(overview.version, (options) => dataWorker.call('original', null, options));
  const [generatedAt] = useState(() => Date.now());
  const cells = useMemo(() => original.data && buildNotebook({ project, report, original: original.data, appVersion, generatedAt }), [original.data, project, report, generatedAt]);
  if (original.error) return <ErrorNotice error={original.error} />;
  if (!cells) return <ProgressNotice progress={{ label: 'Writing the notebook', fraction: null }} />;
  const code = cells.filter((c) => c.type === 'code').map((c) => c.text).join('\n\n');
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[20rem_minmax(0,1fr)] lg:items-start">
      <Panel title="Continue in Python" description="The reading, cleaning, tests and simple charts of this project as code. Use it to check the results, to learn how they are made in pandas and SciPy, or to go further.">
        <div className="grid justify-items-start gap-3">
          <Button onClick={() => download(`${project.name}.ipynb`, notebookFile(cells), 'application/x-ipynb+json')}>
            <FileDown size={16} aria-hidden /> Save as notebook
          </Button>
          <CopyButton text={code}>Copy the code</CopyButton>
          <p className="text-xs leading-relaxed text-muted">Opens in Jupyter, VS Code or Google Colab, next to {project.media ? 'the table saved under Clean' : 'your data file'}. Each test shows the p-value found here beside the one from Python. Models, forecasts and discoveries are not included.</p>
        </div>
      </Panel>
      <ol aria-label="Notebook" className="grid min-w-0 gap-3">
        {cells.map((cell, i) =>
          cell.type === 'code' ? (
            <li key={i} className="min-w-0">
              <pre tabIndex={0} aria-label={`Code ${i + 1}`} className="overflow-auto rounded-md border border-line bg-surface p-4 font-mono text-xs leading-relaxed">
                {cell.text}
              </pre>
            </li>
          ) : (
            <li key={i} className="mt-2 max-w-3xl text-sm leading-relaxed">
              {cell.text.split('\n\n').map((block, j) =>
                block.startsWith('#') ? (
                  <h3 key={j} className={`font-display font-semibold ${block.startsWith('###') ? 'text-base' : 'text-xl'}`}>
                    {tidy(block.replace(/^#+ /, ''))}
                  </h3>
                ) : (
                  <p key={j} className="mt-1 text-muted">
                    {tidy(block)}
                  </p>
                ),
              )}
            </li>
          ),
        )}
      </ol>
    </div>
  );
}

/** Shows the text of a notebook cell without its marks. */
const tidy = (text: string) => text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/`([^`]*)`/g, '$1').replace(/\\([\\`*_[\]<>#|])/g, '$1');

import { useNavigate, useSearch } from '@tanstack/react-router';
import { FileDown, Printer } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { buildReport, reportDocument } from '@/engine/report';
import { useSession } from '@/session/session';
import { reportViews, type ReportView } from '@/session/stages';
import { Button } from '@/ui/Button';
import { download } from '@/ui/download';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, TextArea, TextInput } from '@/ui/form';
import { Panel } from '@/ui/Panel';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { ViewSwitch } from '@/ui/ViewSwitch';
import { Notebook } from './Notebook';
import { Slides } from './Slides';
import { Timeline } from './Timeline';
import { useMaterial } from './useMaterial';
import { WriteUp } from './WriteUp';
import { version as appVersion } from '../../../package.json';

/** Changes whenever the text does. */
const frameKey = (text: string) => Array.from(text).reduce((hash, ch) => (hash * 31 + ch.codePointAt(0)!) | 0, text.length);

export function ReportStage() {
  const { view = 'report' } = useSearch({ from: '/project/$id/report' });
  const navigate = useNavigate();
  const id = useSession((s) => s.open!.project.id);
  const show = (next: ReportView) => void navigate({ to: '/project/$id/report', params: { id }, search: next === 'report' ? {} : { view: next }, replace: true, viewTransition: false });
  return (
    <div className="arrive-children grid grid-cols-[minmax(0,1fr)] gap-5">
      <ViewSwitch views={reportViews} view={view} onChange={show} />
      {view === 'report' && <ReportEditor />}
      {view === 'slides' && <Slides />}
      {view === 'writeup' && <WriteUp />}
      {view === 'python' && <Notebook />}
      {view === 'timeline' && <Timeline />}
    </div>
  );
}

function ReportEditor() {
  const { project, overview } = useSession((s) => s.open!);
  const update = useSession((s) => s.update);
  const frame = useRef<HTMLIFrameElement>(null);
  const [generatedAt] = useState(() => Date.now());
  const material = useMaterial();

  const sections = useMemo(
    () => (material.data && !material.stale ? buildReport({ ...material.data, project, version: overview.version, appVersion, generatedAt }) : null),
    [material.data, material.stale, project, overview.version, generatedAt],
  );
  const html = useMemo(() => sections && reportDocument(project, sections, generatedAt), [sections, project, generatedAt]);
  const change = (next: Partial<typeof project.report>) => void update((p) => ({ report: { ...p.report, ...next } }));

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[20rem_minmax(0,1fr)] lg:items-start">
      <Panel title="Report" description="Built from the calculations in this project. Only your own words are added to them.">
        <div className="grid gap-4">
          <Field label="Author">
            <TextInput maxLength={200} defaultValue={project.report.author} onBlur={(e) => change({ author: e.target.value })} />
          </Field>
          <Field label="Objective" hint="What the work was meant to find out.">
            <TextArea rows={3} maxLength={2000} defaultValue={project.objective} onBlur={(e) => void update(() => ({ objective: e.target.value }))} />
          </Field>
          <Field label="Conclusions" hint="Left out of the report until you write them.">
            <TextArea rows={5} maxLength={10_000} defaultValue={project.report.conclusions} onBlur={(e) => change({ conclusions: e.target.value })} />
          </Field>
          {sections && (
            <fieldset className="text-sm">
              <legend className="text-muted">Sections</legend>
              <div className="mt-2 grid gap-2">
                {sections.map((s) => (
                  <label key={s.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={!project.report.hidden.includes(s.id)}
                      onChange={(e) => change({ hidden: e.target.checked ? project.report.hidden.filter((h) => h !== s.id) : [...project.report.hidden, s.id] })}
                    />
                    {s.title}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div className="grid gap-2">
            <Button disabled={!html} onClick={() => download(`${project.name} report.html`, html!, 'text/html')}>
              <FileDown size={16} aria-hidden /> Save as HTML
            </Button>
            <Button variant="secondary" disabled={!html} onClick={() => frame.current?.contentWindow?.print()}>
              <Printer size={16} aria-hidden /> Print or save as PDF
            </Button>
            <p className="text-xs leading-relaxed text-muted">For a PDF, choose &quot;Save as PDF&quot; in the print window. The report shows column names, frequent values and charts of the data. Check it before you share it.</p>
          </div>
        </div>
      </Panel>
      {material.error ? (
        <ErrorNotice error={material.error} />
      ) : !html ? (
        <ProgressNotice progress={material.progress ?? { label: 'Writing the report', fraction: null }} />
      ) : (
        // Without scripts, and isolated: the report contains text from files. A new frame for each version,
        // because Safari may keep the old text when the content changes twice in quick succession.
        <iframe key={frameKey(html)} ref={frame} title="Report preview" sandbox="allow-same-origin allow-modals" srcDoc={html} className="h-[80dvh] w-full rounded-lg border border-line bg-white" />
      )}
    </div>
  );
}

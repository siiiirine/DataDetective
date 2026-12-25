import { Link, useLocation } from '@tanstack/react-router';
import { useSession } from '@/session/session';
import { useSettings } from '@/session/settings';
import type { StagePath } from '@/session/stages';
import type { Project } from '@/storage/projects';

type Stage = StagePath;
interface Step {
  purpose: string;
  /** What to do here, depending on what has been done so far. */
  todo: (project: Project) => string;
  next: { stage: Stage; label: string };
}

const steps: Record<Stage, Step> = {
  overview: {
    purpose: 'Get your bearings before going into detail.',
    todo: () => 'Read what stands out, and check what needs attention. Everything here comes from calculations you can open and question.',
    next: { stage: 'data', label: 'Data: check the columns and their types' },
  },
  items: {
    purpose: 'Look at the items themselves and check them before training.',
    todo: (p) => (p.prepared.out.length || Object.keys(p.prepared.labels).length ? 'Your decisions are kept. Open Prepare for the list of files, the splits and the normalisation.' : 'Start with Health. Copies in more than one split make a model look better than it is.'),
    next: { stage: 'data', label: 'Data: the measurements as a table' },
  },
  data: {
    purpose: 'See what the dataset contains.',
    todo: () => 'Check that every column has the right type. A number column read as text cannot be averaged. Select a column to see its values.',
    next: { stage: 'clean', label: 'Clean: find and repair faults' },
  },
  ask: {
    purpose: 'Get a quick figure or chart.',
    todo: () => 'Type a question or choose the calculation yourself. Read "Understood as" before trusting the answer.',
    next: { stage: 'investigate', label: 'Investigate: test an idea properly' },
  },
  clean: {
    purpose: 'Find out whether the data is fit for analysis.',
    todo: (p) => (p.applied === 0 ? 'Start with the issues marked High. Every fix shows its effect first, and every step can be undone. You may also decide to change nothing.' : 'Compare the original with the cleaned data below the issues. Look for steps that removed more than you meant to.'),
    next: { stage: 'explore', label: 'Explore: look for patterns' },
  },
  explore: {
    purpose: 'Learn which patterns and relationships are present.',
    todo: () => 'Open the first few discoveries and look at the chart before the numbers. A relationship between two columns does not show that one causes the other.',
    next: { stage: 'investigate', label: 'Investigate: question what you found' },
  },
  investigate: {
    purpose: 'Turn a question into evidence for or against it.',
    todo: (p) => (p.investigations.length === 0 ? 'Choose a suggested question or write your own, then say what you expect before running a test. Setting some rows aside first lets you check an idea on new data.' : 'Look for another explanation before you record a verdict, for example a third column behind both.'),
    next: { stage: 'model', label: 'Model: predict a column, if you need to' },
  },
  model: {
    purpose: 'Find out whether a column can be predicted, and from what.',
    todo: (p) => (p.experiments.length === 0 ? 'Choose what to predict and leave out columns you would not know beforehand. The standard settings are a good start.' : 'Compare with the baseline first. Do the final test only once, after settling on a model.'),
    next: { stage: 'report', label: 'Report: write down what you learned' },
  },
  time: {
    purpose: 'Follow a figure over time and look ahead.',
    todo: () => 'Look for missing periods and lasting changes before forecasting. A method is only useful if it beats repeating the last value.',
    next: { stage: 'report', label: 'Report: write down what you learned' },
  },
  report: {
    purpose: 'Share what was done and what it means.',
    todo: (p) => (p.report.conclusions ? 'Read the limitations section once more, then save the report.' : 'Write the conclusions in your own words. The figures, methods and limitations are filled in for you.'),
    next: { stage: 'explore', label: 'Explore: go back for another question' },
  },
};

export function Guide({ id }: { id: string }) {
  const project = useSession((s) => s.open!.project);
  const { mode, change } = useSettings();
  const stage = useLocation({ select: (l) => l.pathname.split('/').at(-1) as Stage });
  const step = steps[stage] as Step | undefined;
  if (mode !== 'guided' || !step) return null;
  return (
    <aside aria-label="Guidance" className="mt-5 flex flex-wrap items-start justify-between gap-x-8 gap-y-2 border-l-2 border-data pl-4 text-sm leading-relaxed">
      <p className="max-w-3xl min-w-0 flex-1 basis-80">
        <span className="font-medium">{step.purpose}</span> <span className="text-muted">{step.todo(project)}</span>
      </p>
      <p className="grid gap-1">
        <Link to={`/project/$id/${step.next.stage}`} params={{ id }} className="text-action underline underline-offset-4">
          Next, {step.next.label}
        </Link>
        <button type="button" className="justify-self-start text-muted hover:text-ink" onClick={() => change({ mode: 'advanced' })}>
          Hide guidance
        </button>
      </p>
    </aside>
  );
}

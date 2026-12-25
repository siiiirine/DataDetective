import { useMemo, useState } from 'react';
import type { ChartData } from '@/engine/chart';
import { estimates, groupsIn, planProblem, powerOf, sampleSize, type Design, type StudyPlan } from '@/stats/power';
import { ChartView } from '@/ui/chart/ChartView';
import { Field, Select, TextInput } from '@/ui/form';
import { count, percent } from '@/ui/format';

const designs: Record<Design, { name: string; example: string }> = {
  'two-means': { name: 'Compare the averages of two groups', example: 'Do students who sleep more get higher grades than those who sleep less?' },
  paired: { name: 'Compare before and after in the same people', example: 'Does resting heart rate fall after eight weeks of training?' },
  anova: { name: 'Compare the averages of three or more groups', example: 'Do plants grow differently under four kinds of light?' },
  'two-shares': { name: 'Compare two shares', example: 'Do more people click the new button than the old one?' },
  correlation: { name: 'Relate two numbers', example: 'Does reaction time change with age?' },
  'estimate-share': { name: 'Estimate a share in a survey', example: 'What share of students at a school of 1,200 cycle there?' },
  'estimate-mean': { name: 'Estimate an average', example: 'How many hours do people sleep, to within a quarter of an hour?' },
};
const sizes: Partial<Record<Design, [string, number][]>> = {
  'two-means': [['Small', 0.2], ['Medium', 0.5], ['Large', 0.8]],
  paired: [['Small', 0.2], ['Medium', 0.5], ['Large', 0.8]],
  anova: [['Small', 0.1], ['Medium', 0.25], ['Large', 0.4]],
  correlation: [['Weak', 0.1], ['Moderate', 0.3], ['Strong', 0.5]],
};
const effectNames: Partial<Record<Design, [string, string]>> = {
  'two-means': ["Difference to detect (Cohen's d)", 'The difference between the averages, divided by the standard deviation.'],
  paired: ['Change to detect (Cohen’s d of the changes)', 'The average change, divided by the standard deviation of the changes.'],
  anova: ["Difference to detect (Cohen's f)", 'The spread of the group averages, divided by the standard deviation within groups.'],
  correlation: ['Correlation to detect', 'From -1 to 1.'],
};

export function SampleSize() {
  const [design, setDesign] = useState<Design>('two-means');
  const [form, setForm] = useState({ effect: '0.5', groups: '4', first: '0.5', second: '0.6', margin: '0.05', meanMargin: '0.25', spread: '1.5', population: '', alpha: '0.05', power: '0.8', loss: '10' });
  const field = (key: keyof typeof form) => ({ value: form[key], inputMode: 'decimal' as const, className: 'w-28', onChange: (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [key]: e.target.value }) });
  const plan = useMemo((): StudyPlan => {
    // A comma is how much of the world writes decimals.
    const read = (text: string) => (text.trim() === '' ? NaN : Number(text.trim().replace(',', '.')));
    return { design, effect: read(form.effect), groups: read(form.groups), shares: [read(form.first), read(form.second)], margin: read(design === 'estimate-mean' ? form.meanMargin : form.margin), spread: read(form.spread), population: form.population.trim() === '' || !estimates(design) ? null : read(form.population), alpha: read(form.alpha), power: read(form.power) };
  }, [design, form]);
  const loss = Number(form.loss.replace(',', '.')) / 100;
  const problem = planProblem(plan) ?? (loss >= 0 && loss < 1 ? null : 'Enter an expected loss from 0 to 99 percent.');
  const n = useMemo(() => (problem ? null : sampleSize(plan)), [plan, problem]);
  const groups = groupsIn(plan);
  const invite = n === null ? 0 : Math.ceil(n / (1 - loss) - 1e-9);
  const chart = useMemo(() => (n === null || estimates(design) ? null : curve(plan, n)), [plan, n, design]);
  const names = effectNames[design];

  return (
    <section aria-label="Sample size" className="grid grid-cols-[minmax(0,1fr)] gap-8 lg:grid-cols-[22rem_minmax(0,1fr)] lg:items-start">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 rounded-lg border border-line bg-surface p-5">
        <Field label="What do you want to do?" hint={`Example: ${designs[design].example}`}>
          <Select
            value={design}
            onChange={(e) => {
              const next = e.target.value as Design;
              setDesign(next);
              const middle = sizes[next]?.[1]?.[1];
              if (middle) setForm({ ...form, effect: String(middle) });
            }}
          >
            {Object.entries(designs).map(([key, { name }]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
        {names && (
          <div className="grid gap-2">
            <Field label={names[0]} hint={names[1]}>
              <TextInput {...field('effect')} />
            </Field>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Usual sizes">
              {sizes[design]!.map(([name, value]) => (
                <button key={name} type="button" aria-pressed={plan.effect === value} onClick={() => setForm({ ...form, effect: String(value) })} className="min-h-8 rounded-md border border-line px-3 text-sm text-muted hover:border-muted hover:text-ink aria-pressed:border-ink aria-pressed:text-ink">
                  {name}
                </button>
              ))}
            </div>
          </div>
        )}
        {design === 'anova' && (
          <Field label="Number of groups">
            <TextInput {...field('groups')} />
          </Field>
        )}
        {design === 'two-shares' && (
          <div className="flex gap-3">
            <Field label="Share in one group">
              <TextInput {...field('first')} />
            </Field>
            <Field label="Share in the other">
              <TextInput {...field('second')} />
            </Field>
          </div>
        )}
        {design === 'estimate-share' && (
          <>
            <Field label="Margin of error" hint="0.05 means within 5 percentage points on either side.">
              <TextInput {...field('margin')} />
            </Field>
            <Field label="Share you expect" hint="0.5 needs the most people, so it is the safe choice.">
              <TextInput {...field('first')} />
            </Field>
          </>
        )}
        {design === 'estimate-mean' && (
          <>
            <Field label="Margin of error" hint="In the unit of the values.">
              <TextInput {...field('meanMargin')} />
            </Field>
            <Field label="Standard deviation you expect" hint="From an earlier study or a small trial, in the same unit.">
              <TextInput {...field('spread')} />
            </Field>
          </>
        )}
        {estimates(design) && (
          <Field label="Size of the whole group" hint="Leave empty if it is large or unknown.">
            <TextInput {...field('population')} />
          </Field>
        )}
        <details className="text-sm">
          <summary className="cursor-pointer text-muted hover:text-ink">Risks and drop-outs</summary>
          <div className="grid gap-4 pt-4">
            <Field label="Accepted risk of a false alarm (α)" hint={estimates(design) ? '0.05 gives a 95% interval.' : 'Two-sided. 0.05 is usual.'}>
              <TextInput {...field('alpha')} />
            </Field>
            {!estimates(design) && (
              <Field label="Chance of finding the effect (power)" hint="0.8 is usual, 0.9 is safer.">
                <TextInput {...field('power')} />
              </Field>
            )}
            <Field label="Expected loss, in percent" hint="People who drop out or give no usable answer.">
              <TextInput {...field('loss')} />
            </Field>
          </div>
        </details>
      </div>
      <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
        <div aria-live="polite">
          {problem ? (
            <p className="border-l-2 border-warn pl-4">{problem}</p>
          ) : n === null ? (
            <p className="border-l-2 border-warn pl-4">This would need more than a million. The effect or margin is too small to study this way.</p>
          ) : (
            <>
              <p className="font-display text-6xl leading-none font-semibold tracking-tight sm:text-7xl">{count(n * groups)}</p>
              <p className="mt-3 text-xl">{groups > 1 ? `in total, ${count(n)} in each of the ${groups} groups` : design === 'paired' ? 'people, each measured twice' : 'people or items'}</p>
              <p className="mt-3 max-w-2xl leading-relaxed text-muted">
                {estimates(design)
                  ? `With that many, the ${Number((100 * (1 - plan.alpha)).toFixed(1))}% interval reaches about ${plan.margin} to either side of the result.`
                  : `If the effect is really this large, ${percent(plan.power)} of such studies would find it. Those that look for it where there is none would raise a false alarm in ${percent(plan.alpha)} of cases.`}
                {loss > 0 && ` Invite ${count(invite * groups)} to allow for a loss of ${percent(loss)}.`}
              </p>
            </>
          )}
        </div>
        {chart && !problem && (
          <div className="rounded-lg border border-line bg-surface p-5">
            <ChartView chart={chart} height={300} compact />
            <p className="mt-3 text-sm text-muted">The curve flattens: beyond the marked size, each further person adds less.</p>
          </div>
        )}
        <div className="max-w-2xl text-sm leading-relaxed text-muted">
          <p className="font-medium text-ink">Before you rely on it</p>
          <ul className="mt-2 grid list-disc gap-1.5 pl-5">
            {estimates(design) ? (
              <li>It assumes a random sample. A survey that only reaches some kinds of people is off by more than the margin, however many answer.</li>
            ) : (
              <>
                <li>Choose the smallest effect that would matter to you, not the one you hope for.</li>
                <li>&quot;Small&quot;, &quot;medium&quot; and &quot;large&quot; are rough conventions. An earlier study in your field is a better guide.</li>
              </>
            )}
            <li>People measured together, such as pupils of one class, count for less than independent ones. You then need more.</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

/** Chance of finding the effect for a range of sizes around the answer. */
function curve(plan: StudyPlan, n: number): ChartData {
  const end = Math.max(10, Math.ceil(n * 2.2));
  const points = Array.from({ length: 41 }, (_, i) => Math.max(plan.design === 'correlation' ? 4 : 2, Math.round((end * i) / 40)));
  const at = [...new Set([...points, n])].sort((a, b) => a - b).map((size): [number, number] => [size, powerOf(plan, size)]);
  const per = groupsIn(plan) > 1 ? 'Size of each group' : 'Size of the sample';
  return {
    title: 'Chance of finding the effect',
    xLabel: per,
    yLabel: 'Chance of finding the effect',
    shape: { kind: 'lines', time: false, area: false, series: [{ name: 'Chance', points: at }], marks: [{ x: n, label: `${count(n)}` }] },
    notes: [],
    rowsUsed: 0,
    rowsTotal: 0,
    table: { columns: [per, 'Chance of finding the effect'], rows: at.map(([size, power]) => [size, Number(power.toFixed(4))]) },
  };
}

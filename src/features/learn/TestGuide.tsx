import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import type { AnalysisMethod } from '@/core/investigation';
import { methods } from '@/stats/methods';

type Goal = 'groups' | 'same' | 'change' | 'relate' | 'explain' | 'scale' | 'one';
interface Question {
  key: string;
  ask: string;
  choices: Record<string, string>;
}

const goals: Record<Goal, string> = {
  groups: 'Compare groups of different people or things',
  same: 'Compare several measurements of the same people or things',
  change: 'See whether groups changed differently, such as treated and control',
  relate: 'See whether two numbers go together',
  explain: 'Explain an outcome by several columns at once',
  scale: 'Check whether questions of a survey belong together',
  one: 'Compare one group with a known value',
};
const outcome: Question = { key: 'outcome', ask: 'What do you compare?', choices: { number: 'A number, such as time or price', rank: 'Answers with an order, such as never to always', label: 'A label, such as yes or no' } };
const plainOutcome: Question = { key: 'outcome', ask: 'What do you compare?', choices: { number: 'A number, such as time or price', label: 'A label, such as yes or no' } };
const shape: Question = { key: 'shape', ask: 'How do the numbers look?', choices: { fair: 'Roughly even, or at least 30 in each group', lopsided: 'Few and lopsided, with extremes, or only ranks' } };

function questions(goal: Goal, a: Record<string, string>): Question[] {
  if (goal === 'groups') {
    if (a['outcome'] === 'label') return [outcome, { key: 'expected', ask: 'How many rows are there?', choices: { many: 'At least 5 expected in every combination', few: 'Fewer, and both have only two labels' } }];
    const count: Question = { key: 'count', ask: 'How are the groups formed?', choices: { two: 'Two groups', more: 'Three or more groups', ...(a['outcome'] === 'rank' ? {} : { both: 'By two things at once, such as sex and treatment', held: 'Any number, with something else held constant, such as age' }) } };
    return [outcome, count, ...(a['outcome'] === 'rank' || a['count'] === 'both' || a['count'] === 'held' ? [] : [shape])];
  }
  if (goal === 'same') {
    const times: Question = { key: 'times', ask: 'How many measurements are there?', choices: { two: 'Two, such as before and after', more: 'Three or more' } };
    return a['outcome'] === 'label' ? [outcome] : [outcome, times, ...(a['outcome'] === 'rank' ? [] : [shape])];
  }
  if (goal === 'relate') return [{ key: 'line', ask: 'What does a scatter plot look like?', choices: { straight: 'A straight line, without extreme points', steady: 'Steadily up or down, but bent or with extremes' } }];
  if (goal === 'one' || goal === 'explain') return [plainOutcome];
  return [];
}

function answer(goal: Goal, a: Record<string, string>): { method: AnalysisMethod; instead?: [AnalysisMethod, string] } {
  switch (goal) {
    case 'groups':
      if (a['outcome'] === 'label') return a['expected'] === 'few' ? { method: 'fisher-exact' } : { method: 'chi-square', instead: ['two-proportions', 'If both columns have only two labels, this also gives the difference between the shares.'] };
      if (a['count'] === 'both') return { method: 'two-way-anova' };
      if (a['count'] === 'held') return { method: 'ancova', instead: ['regression', 'It gives the same comparison, with the size of every effect.'] };
      if (a['outcome'] === 'rank') return { method: a['count'] === 'more' ? 'kruskal-wallis' : 'mann-whitney' };
      if (a['count'] === 'two') return a['shape'] === 'lopsided' ? { method: 'mann-whitney' } : { method: 'welch-t', instead: ['mann-whitney', 'If a few extreme values decide the averages, compare ranks.'] };
      return a['shape'] === 'lopsided' ? { method: 'kruskal-wallis' } : { method: 'welch-anova', instead: ['anova', 'Courses often ask for this one. It needs a similar spread in all groups.'] };
    case 'same':
      if (a['outcome'] === 'label') return { method: 'mcnemar' };
      if (a['times'] === 'more') return a['outcome'] === 'rank' || a['shape'] === 'lopsided' ? { method: 'friedman' } : { method: 'repeated-anova', instead: ['friedman', 'If a few extreme values decide the averages, compare ranks.'] };
      if (a['outcome'] === 'rank') return { method: 'wilcoxon' };
      return a['shape'] === 'lopsided' ? { method: 'wilcoxon' } : { method: 'paired-t', instead: ['wilcoxon', 'If a few extreme changes decide the average, compare ranks.'] };
    case 'relate':
      return a['line'] === 'steady' ? { method: 'spearman', instead: ['kendall', 'With few rows and many equal values, this is steadier.'] } : { method: 'pearson', instead: ['spearman', 'If the points bend or a few lie far away, use ranks.'] };
    case 'one':
      return a['outcome'] === 'label' ? { method: 'one-proportion' } : { method: 'one-sample-t' };
    case 'change':
      return { method: 'mixed-anova', instead: ['ancova', 'With two measurements, you can also compare the later one while the earlier one is held constant.'] };
    case 'scale':
      return { method: 'reliability' };
    case 'explain':
      return { method: a['outcome'] === 'label' ? 'logistic' : 'regression' };
  }
}

export function TestGuide() {
  const [goal, setGoal] = useState<Goal>('groups');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const asked = questions(goal, answers);
  // Unanswered questions count as their first choice, so there is always a result to read.
  const complete = { ...Object.fromEntries(asked.map((q) => [q.key, Object.keys(q.choices)[0]!])), ...answers };
  const { method, instead } = answer(goal, complete);
  const info = methods[method];
  const choices = (name: string, options: Record<string, string>, value: string, change: (v: string) => void) => (
    <div className="mt-3 grid gap-2">
      {Object.entries(options).map(([key, label]) => (
        <label key={key} className="flex cursor-pointer items-center gap-3 rounded-md border border-line px-4 py-2.5 hover:border-muted has-checked:border-ink has-checked:bg-raised">
          <input type="radio" name={name} checked={value === key} onChange={() => change(key)} />
          {label}
        </label>
      ))}
    </div>
  );
  return (
    <section aria-label="Find a test" className="grid grid-cols-[minmax(0,1fr)] gap-10 lg:grid-cols-2 lg:items-start">
      <div className="grid gap-7">
        <fieldset>
          <legend className="font-display text-lg font-semibold">What do you want to do?</legend>
          {choices('goal', goals, goal, (v) => {
            setGoal(v as Goal);
            setAnswers({});
          })}
        </fieldset>
        {asked.map((q) => (
          <fieldset key={`${goal} ${q.key}`} className="arrive">
            <legend className="font-display text-lg font-semibold">{q.ask}</legend>
            {choices(q.key, q.choices, complete[q.key]!, (v) => setAnswers({ ...answers, [q.key]: v }))}
          </fieldset>
        ))}
      </div>
      <div key={method} className="arrive rounded-lg border border-line bg-surface p-6 lg:sticky lg:top-24" aria-live="polite">
        <p className="text-sm text-muted">Use this</p>
        <h2 className="mt-1 text-3xl font-semibold tracking-tight">{info.name}</h2>
        <p className="mt-3 text-lg leading-relaxed">{info.question}</p>
        <dl className="mt-6 grid gap-5 text-sm leading-relaxed">
          <div>
            <dt className="font-medium">It assumes at the start (null hypothesis)</dt>
            <dd className="mt-0.5 text-muted">{info.nullHypothesis}</dd>
          </div>
          <div>
            <dt className="font-medium">It is only valid if</dt>
            <dd className="mt-0.5 text-muted">
              <ul className="grid list-disc gap-1 pl-5">
                {info.assumptions.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ul>
            </dd>
          </div>
          <div>
            <dt className="font-medium">Keep in mind</dt>
            <dd className="mt-0.5 text-muted">{info.limitations.join(' ')}</dd>
          </div>
          {instead && (
            <div>
              <dt className="font-medium">Or: {methods[instead[0]].name}</dt>
              <dd className="mt-0.5 text-muted">{instead[1]}</dd>
            </div>
          )}
        </dl>
        <p className="mt-6 text-sm leading-relaxed">
          You can run it under Investigate in any project.{' '}
          <Link to="/datasets" className="text-action underline underline-offset-4">
            Try it on a sample dataset
          </Link>
        </p>
      </div>
    </section>
  );
}

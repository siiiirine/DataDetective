import type { ColumnProfile } from '@/engine/profile';
import type { QualityReport } from '@/engine/quality';
import type { Project } from '@/storage/projects';

/** What the criteria may look at: the real state of the project, never a claim by the person. */
export interface ChallengeState {
  project: Project;
  rows: number;
  profiles: ColumnProfile[];
  quality: QualityReport;
}
interface Base {
  id: string;
  text: string;
  hint: string;
  /** Shown once the objective is met. */
  explanation: string;
}
export type Objective = Base &
  (
    | { type: 'state'; met: (state: ChallengeState) => boolean }
    | { type: 'answer'; input: 'number' | 'text'; label: string; options?: string[]; met: (answer: string) => boolean }
  );
export interface Challenge {
  id: string;
  title: string;
  dataset: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  skill: string;
  description: string;
  objectives: Objective[];
}

const near = (target: number, tolerance: number) => (answer: string) => answer.trim() !== '' && Math.abs(Number(answer.replace(',', '.')) - target) <= tolerance;
/** Several dates may be given in any order, separated by spaces or commas. */
const dates = (wanted: string[]) => (answer: string) => {
  const given = new Set(answer.match(/\d{4}-\d{2}-\d{2}/g) ?? []);
  return given.size === wanted.length && wanted.every((d) => given.has(d));
};
const column = (s: ChallengeState, name: string) => s.profiles.find((p) => p.name === name);
const runs = (s: ChallengeState, target: string) => s.project.experiments.filter((e) => e.config.target === target);

export const challenges: Challenge[] = [
  {
    id: 'clean-orders', title: 'Tidy the shop', dataset: 'shop-orders', difficulty: 'Beginner', skill: 'Clean an inconsistent dataset',
    description: 'A shop exported its orders, and the file is a mess. Make it fit for analysis without throwing away good orders.',
    objectives: [
      { id: 'repeats', type: 'state', text: 'No order appears twice.', hint: 'Under Clean, look for the issue "Repeated rows".', explanation: 'Fifteen orders were in the file twice. Every total would have counted them double.', met: (s) => !s.quality.issues.some((i) => i.check === 'duplicate-rows') },
      { id: 'cities', type: 'state', text: 'Each of the four cities is spelled one way.', hint: 'Spelling, capitals and trailing spaces all make a new label. One of the suggested fixes merges them.', explanation: '"Paris", "paris" and "PARIS " are one city. Left alone, every comparison between cities splits it into three.', met: (s) => column(s, 'city')?.distinct === 4 },
      { id: 'prices', type: 'state', text: 'Every price is a real price.', hint: 'Two things are wrong: text among the numbers, and a stand-in number that no product costs. Mark them as missing.', explanation: 'Nine prices said "to confirm" and four said 9999. A missing price is honest; 9999 would have ruined every average.', met: (s) => { const p = column(s, 'price'); return p?.kind === 'number' && p.unreadable === 0 && (p.numeric?.max ?? Infinity) < 100; } },
      { id: 'quantities', type: 'state', text: 'No order has a negative quantity.', hint: 'Use the operation that keeps only rows that match, with quantity more than 0.', explanation: 'Six orders had a negative quantity. They might be returns, so in real work you would ask before removing them.', met: (s) => (column(s, 'quantity')?.numeric?.min ?? -1) > 0 },
      { id: 'kept', type: 'state', text: 'At least 590 of the 600 orders are still there.', hint: 'Dropping every row with a gap costs too much. Undo it in the history if you did.', explanation: 'Cleaning should remove faults and keep the rest. A missing delivery time does not spoil the price of the same order.', met: (s) => s.rows >= 590 && s.rows <= 600 },
      { id: 'fastest', type: 'answer', input: 'text', label: 'City', options: ['Lille', 'Lyon', 'Nantes', 'Paris'], text: 'Which city gets its orders fastest?', hint: 'Under Ask, try "average delivery days by city".', explanation: 'Paris waits about 3 days, the others about 5.', met: (a) => a === 'Paris' },
    ],
  },
  {
    id: 'faulty-meter', title: 'The faulty meter', dataset: 'electricity', difficulty: 'Beginner', skill: 'Detect unusual observations',
    description: 'A household meter gave a wrong reading on a few days. Tell faults from ordinary ups and downs.',
    objectives: [
      { id: 'missing', type: 'answer', input: 'number', label: 'Days', text: 'How many days are missing between the first and the last?', hint: 'The Time stage says how many days have no value.', explanation: 'One full week is missing. The file does not show this by itself, because the rows are simply not there.', met: near(7, 0) },
      { id: 'faults', type: 'answer', input: 'text', label: 'Dates, such as 2024-01-31', text: 'On which five days is the reading clearly wrong?', hint: 'Under Time, follow kwh by day. The table of unusual periods shows how far each one is out. Faults are more than ten times the usual spread away.', explanation: 'Three readings were far too high and two were almost zero. The other unusual days are only a little out, which happens by chance in two years.', met: dates(['2024-04-30', '2024-09-17', '2025-02-05', '2025-07-09', '2025-10-02']) },
      { id: 'season', type: 'answer', input: 'text', label: 'Days', options: ['Working days', 'Weekends'], text: 'On which days of the week is more electricity used?', hint: 'Look at the chart of one season, with a season of seven days.', explanation: 'Use is about 4 kWh higher on Saturday and Sunday. A high value on a Sunday is therefore no reason for alarm.', met: (a) => a === 'Weekends' },
    ],
  },
  {
    id: 'hidden-groups', title: 'Three kinds of request?', dataset: 'server-traffic', difficulty: 'Intermediate', skill: 'Discover hidden groups',
    description: 'A server handles different kinds of request, but the log does not say which is which. A few requests fit no kind at all.',
    objectives: [
      { id: 'groups', type: 'answer', input: 'number', label: 'Groups', text: 'How many separate groups do the requests form?', hint: 'Under Model, open Groups and odd rows. K-means tries several numbers and keeps the clearest.', explanation: 'Three groups: small fast answers, large ones, and slow ones that keep the processor busy.', met: near(3, 0) },
      { id: 'busy', type: 'answer', input: 'number', label: 'Percent', text: 'How busy is the processor in the busiest group, on average?', hint: 'The table under the map shows what sets each group apart, with averages in brackets.', explanation: 'About 75 percent. These are the smaller but slow requests.', met: near(75, 3) },
      { id: 'odd', type: 'answer', input: 'number', label: 'Requests', text: 'A few requests are both large (over 100 kb) and slow (over 300 ms), which no group is. How many?', hint: 'The list of odd rows shows some of them. To count them all, ask: how many rows where response kb is more than 100 and latency ms is more than 300?', explanation: 'Twelve. Each value alone is ordinary; only the combination is odd. Looking at one column at a time would never find them.', met: near(12, 0) },
    ],
  },
  {
    id: 'tutoring', title: 'The misleading average', dataset: 'tutoring', difficulty: 'Intermediate', skill: 'Compare distributions',
    description: 'Students with tutoring score lower than those without. Should the school stop it?',
    objectives: [
      { id: 'first', type: 'state', text: 'Record a test that compares exam scores with and without tutoring.', hint: 'Under Investigate, start a question of your own and choose exam score and tutoring.', explanation: 'Taken together, tutored students score about 7 points lower. The test is right about that, but it does not answer the question.', met: (s) => s.project.investigations.some((i) => i.entries.some((e) => e.type === 'test' && e.analysis.outcome === 'exam score' && e.analysis.others.includes('tutoring'))) },
      { id: 'hidden', type: 'answer', input: 'text', label: 'Column', options: ['prior level', 'sleepless nights'], text: 'Which column explains why?', hint: 'Look for something that goes with both tutoring and the exam score.', explanation: 'Weaker students take tutoring far more often. The two groups were never comparable.', met: (a) => a === 'prior level' },
      { id: 'adjusted', type: 'state', text: 'Record a test that compares students of the same prior level.', hint: 'Choose the regression method with exam score as the outcome, and both tutoring and prior level as predictors.', explanation: 'A regression compares students with the same prior level. The direction reverses.', met: (s) => s.project.investigations.some((i) => i.entries.some((e) => e.type === 'test' && e.analysis.method === 'regression' && e.analysis.outcome === 'exam score' && ['tutoring', 'prior level'].every((c) => e.analysis.others.includes(c)))) },
      { id: 'size', type: 'answer', input: 'number', label: 'Points', text: 'How many points does tutoring add at the same prior level?', hint: 'Read the coefficient of tutoring in the regression.', explanation: 'About 4, with an interval that includes the true value of 5 used to make this data. This is called Simpson’s paradox.', met: near(4.5, 1) },
    ],
  },
  {
    id: 'marathon', title: 'Beat the baseline', dataset: 'marathon', difficulty: 'Beginner', skill: 'Predict a numerical variable',
    description: 'Predict finish times from what is known at the start, and prove that the prediction works on runners the model has not seen.',
    objectives: [
      { id: 'useless', type: 'answer', input: 'text', label: 'Column', options: ['age', 'shirt number', 'temperature', 'weekly km'], text: 'Which column cannot help and should be left out?', hint: 'Ask whether the value says anything about the runner.', explanation: 'The shirt number is only a label. A flexible model may still find patterns in it by accident.', met: (a) => a === 'shirt number' },
      { id: 'trained', type: 'state', text: 'Train a model without that column that is off by less than 13 minutes (root mean squared error).', hint: 'Under Model, predict finish minutes. Compare several models; age works as a curve, which not every model can follow.', explanation: 'The random part of these times is about 11 minutes, so no honest model can do much better than that.', met: (s) => runs(s, 'finish minutes').some((e) => !e.config.features.some((f) => f.name === 'shirt number') && e.results.some((r) => (r.validation.rmse?.mean ?? Infinity) < 13)) },
      { id: 'tested', type: 'state', text: 'Judge your choice once on the rows set aside.', hint: 'Below the scores is the final test.', explanation: 'The test score is close to the validation score. That is what an honest comparison looks like.', met: (s) => runs(s, 'finish minutes').some((e) => e.test) },
      { id: 'most', type: 'answer', input: 'text', label: 'Column', options: ['age', 'race', 'temperature', 'weekly km'], text: 'Which column does the model rely on most?', hint: 'Open the explanation of the model.', explanation: 'Training matters most in this invented data, up to 80 km a week. More than that adds nothing.', met: (a) => a === 'weekly km' },
    ],
  },
  {
    id: 'travel', title: 'Is 70 percent good?', dataset: 'travel-choice', difficulty: 'Intermediate', skill: 'Evaluate a classification model',
    description: 'Predict how people travel, and find out what a score really means and where the model fails.',
    objectives: [
      { id: 'compared', type: 'state', text: 'Compare at least three models that predict the mode with the baseline.', hint: 'Under Model, choose mode as the target. The standard selection is enough.', explanation: 'A score means nothing alone. The baseline shows what can be had without looking at any column.', met: (s) => runs(s, 'mode').some((e) => e.results.filter((r) => !r.skipped).length >= 4 && e.results.some((r) => r.model === 'baseline')) },
      { id: 'baseline', type: 'answer', input: 'number', label: 'Percent', text: 'What share of labels does the baseline get right?', hint: 'Tick "Show every measure" and read the accuracy of the baseline.', explanation: 'About 30 percent, by always answering "train", the most common mode.', met: near(30, 1.5) },
      { id: 'weak', type: 'answer', input: 'text', label: 'Mode', options: ['air', 'bus', 'car', 'train'], text: 'Which mode does the best model recognise worst?', hint: 'Read the table of right and wrong labels row by row.', explanation: 'Bus. It is rare here and similar to train in time and cost, so it is often taken for one. A single overall score hides this.', met: (a) => a === 'bus' },
      { id: 'tested', type: 'state', text: 'Do the final test, once.', hint: 'Settle on one model first.', explanation: 'With only 42 test rows the interval is wide. That is worth reporting along with the score.', met: (s) => runs(s, 'mode').some((e) => e.test) },
    ],
  },
  {
    id: 'nile', title: 'When the river changed', dataset: 'nile', difficulty: 'Advanced', skill: 'Investigate a time series',
    description: 'A hundred years of the river Nile hide one sudden change. Find it, measure it, and make a forecast that takes it into account.',
    objectives: [
      { id: 'when', type: 'answer', input: 'number', label: 'Year', text: 'In which year did the flow change for good?', hint: 'The Time stage marks lasting changes with a vertical line.', explanation: 'Around 1898. Statisticians have used this series for decades to test methods that look for such changes.', met: near(1898.5, 1) },
      { id: 'size', type: 'answer', input: 'number', label: 'Change', text: 'By how much did the yearly flow drop? (100 million cubic metres)', hint: 'Use Compare stretches with the years before and after the change.', explanation: 'By roughly 250, nearly a quarter. The data shows when, not why. A drier climate and the first Aswan dam have both been discussed.', met: (a) => near(250, 50)(a) || near(-250, 50)(a) },
      { id: 'forecast', type: 'state', text: 'Add a forecast to the report.', hint: 'Compare the methods first. Look at whether any clearly beats repeating the last value.', explanation: 'With no trend or season left, the best forecast is close to a flat line with a wide interval. A modest answer can be the right one.', met: (s) => s.project.forecasts.length > 0 },
    ],
  },
];

export function progress(challenge: Challenge, state: ChallengeState): Record<string, boolean> {
  const answers = state.project.challenge?.answers ?? {};
  return Object.fromEntries(challenge.objectives.map((o) => [o.id, o.type === 'state' ? o.met(state) : o.met(answers[o.id] ?? '')]));
}

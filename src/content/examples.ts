import { analysisSchema, type Verdict } from '@/core/investigation';

const test = (use: 'explore' | 'confirm', method: string, outcome: string, others: string[]) => ({ use, analysis: analysisSchema.parse({ method, outcome, others }) });

export interface WorkedExample {
  id: string;
  dataset: string;
  title: string;
  description: string;
  objective: string;
  /** Rows set aside before looking, so that an idea can be checked on new data. */
  holdout: { seed: number; share: number } | null;
  /** The tests are run again each time an example is opened. Only the notes are written in advance, and a test checks them. */
  questions: { question: string; hypothesis: string; steps: ({ use: 'explore' | 'confirm'; analysis: ReturnType<typeof analysisSchema.parse> } | { note: string })[]; verdict: Verdict; reason: string }[];
  conclusions: string;
}

export const examples: WorkedExample[] = [
  {
    id: 'tutoring', dataset: 'tutoring', title: 'Why the average misled the school',
    description: 'A comparison that points the wrong way, the column that explains it, and a check on rows that were held back.',
    objective: 'Decide whether tutoring helps students in the exam.',
    holdout: { seed: 1, share: 0.3 },
    questions: [
      {
        question: 'Do tutored students score higher?', hypothesis: 'Tutoring goes with higher scores.',
        steps: [test('explore', 'welch-t', 'exam score', ['tutoring']), { note: 'The opposite is true, by about 7 points. Before concluding that tutoring harms, check who takes it.' }],
        verdict: 'not-supported', reason: 'Tutored students score lower overall. This says nothing yet about the effect of tutoring.',
      },
      {
        question: 'Who gets tutoring?', hypothesis: 'Weaker students take tutoring more often.',
        steps: [test('explore', 'chi-square', 'tutoring', ['prior level']), { note: 'Nearly three quarters of students with a low prior level take tutoring, against about one in nine with a high level. The two groups are not comparable.' }],
        verdict: 'inconclusive', reason: 'The pattern is very clear in the explored rows but was not tested on the held-back ones.',
      },
      {
        question: 'Does tutoring go with higher scores at the same prior level?', hypothesis: 'With prior level held constant, tutored students score higher.',
        steps: [test('explore', 'regression', 'exam score', ['tutoring', 'prior level']), { note: 'The direction reverses. This idea came from these rows, so it has to be tested on others.' }, test('confirm', 'regression', 'exam score', ['tutoring', 'prior level'])],
        verdict: 'supported', reason: 'The held-back rows show the same: between 2 and 7 points more at the same prior level.',
      },
    ],
    conclusions: 'Tutored students score lower overall only because weaker students take tutoring more often. Among students of the same prior level, those with tutoring score about 4 points higher, and this held on rows that had not been used to find it.\n\nThe students were not assigned to tutoring at random, so other differences between them may play a part.',
  },
  {
    id: 'iris', dataset: 'iris', title: 'A trend that reverses',
    description: 'Real measurements of flowers in which a weak falling trend turns into a rising one within each species.',
    objective: 'Find out whether iris flowers with longer sepals also have wider ones.',
    holdout: null,
    questions: [
      {
        question: 'Are long sepals also wide?', hypothesis: 'Longer sepals are wider.',
        steps: [test('explore', 'spearman', 'sepal width', ['sepal length']), { note: 'Taken together, longer sepals are slightly narrower. That is odd for a flower, so look at the species separately.' }, test('explore', 'regression', 'sepal width', ['sepal length', 'species']), { note: 'Within a species, one more centimetre of length goes with about a third of a centimetre more width.' }],
        verdict: 'inconclusive', reason: 'Clear once species is held constant, but no rows were held back to confirm it.',
      },
    ],
    conclusions: 'Across all flowers, longer sepals are slightly narrower. Within each species, they are wider. The species differ in overall shape, and mixing them hides the relationship.\n\nThe same data suggested and showed this pattern, so it should be checked on other flowers.',
  },
  {
    id: 'doctor-visits', dataset: 'doctor-visits', title: 'Tiny p-values, small effects',
    description: 'Twenty thousand rows make almost everything significant. What matters is how large the effects are.',
    objective: 'Find out whether people visit the doctor less when they pay a larger share of the cost.',
    holdout: null,
    questions: [
      {
        question: 'Do people visit the doctor less when they pay more?', hypothesis: 'Visits fall as the share paid by the patient rises.',
        steps: [test('explore', 'spearman', 'doctor visits', ['coinsurance percent']), { note: 'The p-value is minute, yet the relationship is weak. With 20,190 rows, even small effects are far from chance.' }, test('explore', 'regression', 'doctor visits', ['coinsurance percent', 'chronic diseases', 'self-rated health']), { note: 'Paying everything rather than nothing goes with roughly one visit a year less, at the same state of health. All columns together explain only about 5% of the differences between people.' }],
        verdict: 'inconclusive', reason: 'The direction is as expected, but the same people appear in several years and no rows were held back.',
      },
      {
        question: 'Does self-rated health relate to visits?', hypothesis: 'People who rate their health as poor visit more often.',
        steps: [test('explore', 'kruskal-wallis', 'doctor visits', ['self-rated health']), { note: 'People in poor health average nearly 6 visits a year, those in excellent health fewer than 3.' }],
        verdict: 'inconclusive', reason: 'Visible in the averages, but not checked on held-back rows.',
      },
    ],
    conclusions: 'People who pay a larger share of the cost visit the doctor somewhat less, about one visit a year between paying nothing and paying everything. State of health matters more.\n\nMost differences between people are not explained by these columns. Rows of the same person are not independent, so the p-values are too small.',
  },
];

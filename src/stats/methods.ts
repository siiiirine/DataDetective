/** What each test asks and requires. The interface shows this next to every result. */
export interface MethodInfo {
  name: string;
  question: string;
  nullHypothesis: string;
  alternative: string;
  assumptions: string[];
  limitations: string[];
}

const independent = 'Each row is independent of the others: no repeated measurements of the same subject and no time order.';
const association = 'It shows an association, not a cause.';
const pMeaning = 'A small p-value means the data would be unusual if there were no difference. It does not measure how large or important the difference is.';

const define = <T extends Record<string, MethodInfo>>(methods: T) => methods;

export const methods = define({
  'one-sample-t': {
    name: 'One-sample t-test',
    question: 'Does the average differ from a reference value?',
    nullHypothesis: 'The true average equals the reference value.',
    alternative: 'The true average is different from the reference value.',
    assumptions: [independent, 'The average is a fair summary, so the values are not dominated by extremes.'],
    limitations: [pMeaning],
  },
  'paired-t': {
    name: 'Paired t-test',
    question: 'Does the average change between two measurements of the same subjects?',
    nullHypothesis: 'The true average difference within pairs is zero.',
    alternative: 'The true average difference within pairs is not zero.',
    assumptions: ['Each row holds two measurements of one subject, and subjects are independent.', 'The differences are not dominated by extremes.'],
    limitations: [pMeaning, 'Without a control group, a change may have other explanations.'],
  },
  'welch-t': {
    name: "Welch's t-test",
    question: 'Do two groups have different averages?',
    nullHypothesis: 'Both groups have the same true average.',
    alternative: 'The groups have different true averages.',
    assumptions: [independent, 'Averages are a fair summary of both groups. Equal spread is not required.'],
    limitations: [association, pMeaning],
  },
  'mann-whitney': {
    name: 'Mann-Whitney U test',
    question: 'Do values in one group tend to be larger than in the other?',
    nullHypothesis: 'A value from one group is equally likely to be above or below a value from the other.',
    alternative: 'Values in one group tend to be larger.',
    assumptions: [independent, 'Values can be ranked.'],
    limitations: [association, 'It compares medians only if both groups have the same shape and spread.'],
  },
  wilcoxon: {
    name: 'Wilcoxon signed-rank test',
    question: 'Do two measurements of the same subjects tend to differ?',
    nullHypothesis: 'Differences within pairs are symmetric around zero.',
    alternative: 'Differences within pairs lean in one direction.',
    assumptions: ['Subjects are independent of each other.', 'The differences are roughly symmetric.'],
    limitations: [pMeaning],
  },
  anova: {
    name: 'One-way ANOVA',
    question: 'Do several groups have different averages?',
    nullHypothesis: 'All groups have the same true average.',
    alternative: 'At least one group has a different true average.',
    assumptions: [independent, 'All groups have a similar spread.', 'Averages are a fair summary of each group.'],
    limitations: [association, 'It does not say which groups differ.'],
  },
  'welch-anova': {
    name: "Welch's ANOVA",
    question: 'Do several groups have different averages?',
    nullHypothesis: 'All groups have the same true average.',
    alternative: 'At least one group has a different true average.',
    assumptions: [independent, 'Averages are a fair summary of each group. Equal spread is not required.'],
    limitations: [association, 'It does not say which groups differ.'],
  },
  'kruskal-wallis': {
    name: 'Kruskal-Wallis test',
    question: 'Do values in some groups tend to be larger than in others?',
    nullHypothesis: 'No group tends to have larger values than another.',
    alternative: 'At least one group tends to have larger or smaller values.',
    assumptions: [independent, 'Values can be ranked.'],
    limitations: [association, 'It does not say which groups differ.'],
  },
  'brown-forsythe': {
    name: 'Brown-Forsythe test',
    question: 'Do groups have a different spread?',
    nullHypothesis: 'All groups have the same spread.',
    alternative: 'At least one group has a different spread.',
    assumptions: [independent],
    limitations: ['With many rows, harmless differences in spread are detected.'],
  },
  normality: {
    name: "D'Agostino-Pearson test",
    question: 'Is the shape different from a normal distribution?',
    nullHypothesis: 'The values come from a normal distribution.',
    alternative: 'The values do not come from a normal distribution.',
    assumptions: [independent],
    limitations: ['A large p-value does not prove the values are normal. With many rows, harmless departures are detected.'],
  },
  'chi-square': {
    name: 'Chi-square test of independence',
    question: 'Are two categorical variables related?',
    nullHypothesis: 'The two variables are unrelated.',
    alternative: 'The two variables are related.',
    assumptions: [independent, 'Most combinations are expected to occur at least 5 times.'],
    limitations: [association, 'It does not say which combinations drive the relationship.'],
  },
  'fisher-exact': {
    name: "Fisher's exact test",
    question: 'Are two yes/no variables related?',
    nullHypothesis: 'The two variables are unrelated.',
    alternative: 'The two variables are related.',
    assumptions: [independent],
    limitations: [association, 'An odds ratio is not a ratio of probabilities.'],
  },
  'one-proportion': {
    name: 'Exact binomial test',
    question: 'Does a proportion differ from a reference value?',
    nullHypothesis: 'The true proportion equals the reference value.',
    alternative: 'The true proportion is different from the reference value.',
    assumptions: [independent],
    limitations: [pMeaning],
  },
  'two-proportions': {
    name: 'Two-proportion z-test',
    question: 'Do two groups have different proportions?',
    nullHypothesis: 'Both groups have the same true proportion.',
    alternative: 'The groups have different true proportions.',
    assumptions: [independent, 'Each outcome occurs at least 5 times in each group.'],
    limitations: [association, pMeaning],
  },
  pearson: {
    name: 'Pearson correlation',
    question: 'Do two numbers rise and fall together along a straight line?',
    nullHypothesis: 'There is no linear relationship.',
    alternative: 'There is a linear relationship.',
    assumptions: [independent, 'The relationship is roughly a straight line.', 'No extreme points dominate the result.'],
    limitations: [association, 'It can miss strong relationships that are curved.'],
  },
  spearman: {
    name: 'Spearman rank correlation',
    question: 'Does one number tend to rise, or fall, as the other rises?',
    nullHypothesis: 'There is no consistently rising or falling relationship.',
    alternative: 'There is a consistently rising or falling relationship.',
    assumptions: [independent, 'The relationship does not change direction.'],
    limitations: [association, 'It misses relationships that rise and then fall.'],
  },
  kendall: {
    name: 'Kendall rank correlation',
    question: 'Do pairs of rows tend to be in the same order on both variables?',
    nullHypothesis: 'Order on one variable says nothing about order on the other.',
    alternative: 'Order on the two variables is related.',
    assumptions: [independent, 'The relationship does not change direction.'],
    limitations: [association, 'Its values are usually smaller than those of Pearson or Spearman for the same data.'],
  },
  regression: {
    name: 'Linear regression',
    question: 'How does the outcome change with each predictor while the others are held constant?',
    nullHypothesis: 'No predictor has a linear relationship with the outcome.',
    alternative: 'At least one predictor has a linear relationship with the outcome.',
    assumptions: [independent, 'Relationships are roughly straight lines.', 'The spread of the errors is similar everywhere.', 'No single row dominates the result.'],
    limitations: [association, 'Only the predictors in the model are held constant. Others may still explain the result.'],
  },
});
export type MethodId = keyof typeof methods;

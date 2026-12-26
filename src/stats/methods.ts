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
    limitations: [association, 'The test itself does not say which groups differ. The comparison of pairs below does.'],
  },
  'welch-anova': {
    name: "Welch's ANOVA",
    question: 'Do several groups have different averages?',
    nullHypothesis: 'All groups have the same true average.',
    alternative: 'At least one group has a different true average.',
    assumptions: [independent, 'Averages are a fair summary of each group. Equal spread is not required.'],
    limitations: [association, 'The test itself does not say which groups differ. The comparison of pairs below does.'],
  },
  'kruskal-wallis': {
    name: 'Kruskal-Wallis test',
    question: 'Do values in some groups tend to be larger than in others?',
    nullHypothesis: 'No group tends to have larger values than another.',
    alternative: 'At least one group tends to have larger or smaller values.',
    assumptions: [independent, 'Values can be ranked.'],
    limitations: [association, 'The test itself does not say which groups differ. The comparison of pairs below does.'],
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
    limitations: [association],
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
  'two-way-anova': {
    name: 'Two-way ANOVA',
    question: 'Do two groupings each affect the average, and does the effect of one depend on the other?',
    nullHypothesis: 'The effect of one grouping is the same at every level of the other.',
    alternative: 'The effect of one grouping depends on the other.',
    assumptions: [independent, 'All combinations of groups have a similar spread.', 'Averages are a fair summary of each combination.'],
    limitations: [association, 'If the two groupings interact, the separate effect of each one is an average that may describe no group well.', 'Effects are adjusted for each other (type II sums of squares), as differently sized groups require.'],
  },
  ancova: {
    name: 'ANCOVA',
    question: 'Do groups have different averages once other columns are held constant?',
    nullHypothesis: 'At equal values of the other columns, all groups have the same true average.',
    alternative: 'At equal values of the other columns, at least one group has a different true average.',
    assumptions: [independent, 'The other columns are related to the outcome along straight lines, with the same slope in every group.', 'The spread of the errors is similar everywhere.'],
    limitations: [association, 'Only the columns in the model are held constant. If the groups differed beforehand in other ways, those may still explain the result.'],
  },
  'repeated-anova': {
    name: 'Repeated-measures ANOVA',
    question: 'Does the average change across three or more measurements of the same subjects?',
    nullHypothesis: 'The true average is the same at every measurement.',
    alternative: 'At least one measurement has a different true average.',
    assumptions: ['Each row holds all measurements of one subject, and subjects are independent.', 'Averages are a fair summary of each measurement.'],
    limitations: [pMeaning, 'Without a control group, a change may have other explanations.', "Degrees of freedom are corrected by Greenhouse and Geisser's method, so equal variation between all measurements is not required."],
  },
  friedman: {
    name: 'Friedman test',
    question: 'Do three or more measurements of the same subjects tend to differ?',
    nullHypothesis: 'Within a subject, every order of the measurements is equally likely.',
    alternative: 'Some measurements tend to be higher than others.',
    assumptions: ['Each row holds all measurements of one subject, and subjects are independent.', 'Values can be ranked.'],
    limitations: [pMeaning, 'Without a control group, a change may have other explanations.'],
  },
  'mixed-anova': {
    name: 'Mixed ANOVA (group × time)',
    question: 'Did groups change differently between measurements?',
    nullHypothesis: 'All groups change by the same true amount.',
    alternative: 'At least one group changes by a different amount.',
    assumptions: ['Each row holds all measurements of one subject, and subjects are independent.', 'The changes have a similar spread in all groups.', 'Averages are a fair summary of each group and measurement.'],
    limitations: ['If subjects were not assigned to groups at random, the groups may have changed differently for other reasons.', pMeaning],
  },
  mcnemar: {
    name: 'McNemar test',
    question: 'Did the share of "yes" change between two answers of the same subjects?',
    nullHypothesis: 'Changing from yes to no is as likely as changing from no to yes.',
    alternative: 'One direction of change is more likely.',
    assumptions: ['Each row holds both answers of one subject, and subjects are independent.'],
    limitations: ['Only subjects who changed their answer count. Without a control group, a change may have other explanations.'],
  },
  reliability: {
    name: "Cronbach's alpha",
    question: 'Do several questions measure the same thing, so that they can be added into one score?',
    nullHypothesis: 'This is an estimate, not a test, so there is none.',
    alternative: 'None.',
    assumptions: ['All items are scored in the same direction. Reverse those that are worded the other way round.', 'The items are meant to measure one thing.'],
    limitations: ['Alpha rises with the number of items, even when they fit poorly.', 'A high alpha does not prove that the items measure one thing, or the right thing.'],
  },
  logistic: {
    name: 'Logistic regression',
    question: 'How do the odds of an outcome with two values change with each predictor while the others are held constant?',
    nullHypothesis: 'No predictor is related to the outcome.',
    alternative: 'At least one predictor is related to the outcome.',
    assumptions: [independent, 'Each number is related to the logarithm of the odds along a straight line.', 'There are about 10 rows of the rarer outcome for each term.'],
    limitations: [association, 'An odds ratio is not a ratio of probabilities. When the outcome is common, it looks larger than the difference in probability.', 'Only the predictors in the model are held constant.'],
  },
});
export type MethodId = keyof typeof methods;

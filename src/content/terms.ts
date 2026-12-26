export interface Term {
  name: string;
  /** What it means, in plain words. */
  text: string;
  /** What people often get wrong about it. */
  trap?: string;
}

export const terms: Term[] = [
  { name: 'Accuracy', text: 'The share of predictions that are right.', trap: 'If 95% of emails are not spam, always answering "not spam" is 95% accurate and useless. Compare with that, or use balanced accuracy.' },
  { name: 'Average (mean)', text: 'The sum of the values divided by how many there are.', trap: 'A few extreme values can pull it far away from what is typical. Look at the median too.' },
  { name: 'Baseline', text: 'The simplest possible prediction, such as always answering the average. A model is only useful if it does better.' },
  { name: 'Categorical variable', text: 'A column that holds labels, such as a colour or a country, rather than quantities.', trap: 'Labels written as numbers, such as postcodes, are still labels. Their average means nothing.' },
  { name: 'Comparison of pairs (post-hoc test)', text: 'After a test says that some of several groups differ, this shows which ones. Its p-values are corrected for the number of pairs.', trap: 'Running a t-test for every pair without that correction finds differences that are not there.' },
  { name: 'Confidence interval', text: 'A range of values that fit the data. Made in the same way from many samples, 95% of such ranges would contain the true value.', trap: 'It does not mean that 95% of the rows lie inside it.' },
  { name: 'Confounder', text: 'Something that affects both things you compare, and so creates or hides a relationship between them.', trap: 'Ice cream sales and drowning rise together. Neither causes the other: both follow warm weather.' },
  { name: 'Correlation', text: 'A number from -1 to 1 that says how closely two quantities rise and fall together. 0 means no steady relationship.', trap: 'It does not show what causes what, and it can miss a relationship that is curved.' },
  { name: "Cramér's V", text: 'How closely two label columns are linked, from 0 (not at all) to 1 (one gives away the other).', trap: 'It has no direction, so it does not say which labels go together. The table of combinations does.' },
  { name: "Cronbach's alpha", text: 'How well several questions fit together, usually from 0 to 1. From about 0.7 they are often added into one score.', trap: 'A question worded the other way round lowers it. Reverse its scoring first.' },
  { name: 'Cross-validation', text: 'Judging a model several times, each time on a part of the data it was not trained on.' },
  { name: 'Data leakage', text: 'When a model sees information during training that it would not have in real use, so its test result looks better than it is.', trap: 'Typical causes are copies of the same item in training and test data, or a column that is only known after the outcome.' },
  { name: 'Degrees of freedom', text: 'Roughly the number of rows left over after estimating the averages or slopes a test needs. Written in brackets after a t or F value.' },
  { name: 'Effect size', text: 'How large a difference or relationship is, whatever the number of rows.', trap: 'With many rows a tiny, unimportant difference has a small p-value. The effect size shows that it is tiny.' },
  { name: 'False discovery rate', text: 'The share of findings called significant that are expected to be chance. This app keeps it at 5% when it compares many columns.' },
  { name: 'Hypothesis', text: 'A statement about the world that data could contradict. Write it down before you look at the result.' },
  { name: 'Interaction', text: 'When the effect of one thing depends on another, for example when a treatment helps younger people more than older ones.', trap: 'With an interaction, the average effect may describe nobody.' },
  { name: 'Interquartile range (IQR)', text: 'The width of the middle half of the values, from the lower to the upper quartile. Extreme values do not affect it.' },
  { name: 'Median', text: 'The middle value after sorting. Half of the rows lie below it and half above.' },
  { name: 'Missing at random', text: 'Values that are missing for reasons unrelated to what they would have been.', trap: 'If people with high incomes refuse to state them, the average of the others is too low, and filling the gaps does not repair that.' },
  { name: 'Multiple testing', text: 'Running many tests. With 20 tests of nothing at all, one is expected to give p < 0.05 by chance.', trap: 'Report how many tests you ran, not only those that worked.' },
  { name: 'Normal distribution', text: 'The symmetric bell shape that many averages follow.', trap: 'Data need not look like this for most tests. With about 30 rows or more per group, averages behave well unless the data is very lopsided.' },
  { name: 'Normalisation', text: 'Rescaling values so that different columns or images are comparable, for example to mean 0 and deviation 1.', trap: 'Calculate the mean and deviation from training data only. Using test data is a form of leakage.' },
  { name: 'Null hypothesis', text: 'The assumption of no difference or no relationship, which a test tries to contradict.', trap: 'A large p-value does not prove that it is true. The study may be too small to tell.' },
  { name: 'Odds ratio', text: 'How many times larger the odds of an outcome are. 1 means no difference, 2 means twice the odds.', trap: 'Twice the odds is not twice as likely. If the outcome is common, the difference in probability is much smaller.' },
  { name: 'Ordinal variable', text: 'Labels with an order but no fixed distance between them, such as never, sometimes and always.', trap: 'The step from never to sometimes need not equal the step from sometimes to always, so tests that use ranks are safer than averages.' },
  { name: 'Outlier', text: 'A value far away from the others.', trap: 'It may be the most interesting row. Find out why it is unusual before removing it, and say that you did.' },
  { name: 'Overfitting', text: 'When a model learns the noise of its training data. It does well there and badly on new data.' },
  { name: 'p-value', text: 'How often a difference at least this large would appear if there were really none.', trap: 'It is not the probability that the hypothesis is true, and it says nothing about how large or important the difference is.' },
  { name: 'Paired data', text: 'Two measurements of the same person or thing, such as before and after. They need a test for pairs.' },
  { name: 'Power', text: 'The chance that a study finds an effect that is really there. 80% is a common aim.', trap: 'A study with little power that finds something tends to overestimate it.' },
  { name: 'Precision and recall', text: 'Precision: of those the model flagged, how many were right. Recall: of those it should have flagged, how many it found.' },
  { name: 'Quartile', text: 'One of three values that divide the sorted rows into four equal parts. The second is the median.' },
  { name: 'R² (share explained)', text: 'The share of the variation in an outcome that a model accounts for, from 0 to 1.', trap: 'It always rises when columns are added, even useless ones. Compare on new data, or use the adjusted value.' },
  { name: 'Regression', text: 'A model of how a number changes with one or more others, each while the rest are held constant.' },
  { name: 'Representative sample', text: 'Rows that resemble the whole group you want to say something about.', trap: 'A large sample does not repair a biased one. A survey of your friends stays a survey of your friends.' },
  { name: "Simpson's paradox", text: 'A trend that appears in every group and reverses when the groups are put together, because the groups differ in size or level.' },
  { name: 'Standard deviation', text: 'How far values typically lie from their average, in the unit of the values.', trap: 'It describes the rows. The standard error describes how uncertain the average is, and is much smaller.' },
  { name: 'Standard error', text: 'How much an estimate, such as an average, would vary from one sample to the next. It shrinks as the sample grows.' },
  { name: 'Statistically significant', text: 'The p-value is below a limit chosen beforehand, usually 0.05.', trap: 'It does not mean important, large or certain. Write the effect and its interval as well.' },
  { name: 'Training, validation and test data', text: 'Training data teaches the model, validation data helps to choose between models, and test data is used once at the end.', trap: 'If you use the test data to make choices, it is validation data, and you have no test left.' },
  { name: 'Type I and type II error', text: 'Type I: finding a difference that is not there. Type II: missing one that is.' },
];

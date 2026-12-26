# How DataDetective calculates its results

This page is for anyone who needs to judge or cite a result. The app shows the same information next to each result, in shorter form.

## Principles

- A missing value is never treated as zero, and an extreme value is never called an error.
- Every result states how many rows it used and whether they were a sample.
- An association is never presented as a cause, and a hypothesis never receives a verdict automatically.
- p-values are shown with an effect size, and are never used to rank findings.

## Statistics

Tests: one-sample, paired and Welch t-tests, Mann-Whitney U, Wilcoxon signed-rank, one-way and Welch ANOVA, Kruskal-Wallis, Brown-Forsythe, chi-square, Fisher's exact, exact binomial, two proportions, Pearson, Spearman and Kendall correlation, normality, and linear regression with checks of the residuals and variance inflation.

For designs with more than two columns: two-way ANOVA and ANCOVA, repeated-measures ANOVA, Friedman, mixed ANOVA (group × time), McNemar, logistic regression, and Cronbach's alpha with Feldt's interval.

They are implemented in `src/stats` and compared with stored SciPy 1.18 values across normal, tied, tiny, skewed and extreme inputs. The relative tolerance is 1e-9, or 1e-5 for values near one billion that differ by about 1.

The designs, the comparisons of pairs and logistic regression are compared with statsmodels and SciPy in the same way as the notebook, described below.

The Welch versions are the defaults because they do not assume equal spread. The app does not switch tests after a normality check: choosing a test from the same data distorts its error rate.

### Which groups differ

After a test of three or more groups, every pair is compared with a correction for the number of pairs: Games-Howell after Welch's ANOVA, Tukey after the classic ANOVA, Dunn with Holm's correction after Kruskal-Wallis, and paired comparisons with Holm's correction for repeated measurements. After a chi-square test, the cells that differ most from what independence predicts are listed, corrected in the same way.

### Repeated measurements

Each row must hold all measurements of one subject. Rows with a gap are left out, and the result says how many. p-values use the Greenhouse-Geisser correction, because equal spread of the differences is rarely met. Columns are suggested as repeated measurements from their names, such as `score_before` and `score_after`. That is a guess for you to confirm.

### Logistic regression

Fitted by iteratively reweighted least squares. If a column separates the two outcomes perfectly, no finite estimate exists, and the app says so instead of showing one.

## Surveys

- **Ordered answers.** Common scales, such as strongly disagree to strongly agree, are recognised in English, and any other order can be set by hand. Ordered answers are compared by rank. Where a method needs numbers, an answer counts as its position: 1 for the lowest. The result says so.
- **Several answers in one cell** can be split into one yes/no column per answer. Empty cells stay empty: not answering is not a no.
- **Numbers in words.** "5-10" becomes its middle and "about 12" becomes 12. The preview shows how many cells are affected, because this loses detail.
- **Scores.** An average or sum of questions, with reversed scoring where needed. A row with a missing answer gets no score.
- **Questions worded the other way** are found by the sign of the first principal component. The app shows what alpha would be with them reversed, and changes nothing by itself.

## Discoveries

- **Relationships.** Each pair of columns gets rank-based tests, so extreme values do not create or hide findings. All p-values of one exploration are corrected together (Benjamini-Hochberg, 5%). A finding also needs a strength of at least 0.1.
- **Order.** Strength × precision × completeness. Columns that already appeared move down.
- **Relationships with dates** are described but not tested, because rows close in time are rarely independent.
- **Separate groups.** K-means with 2 to 6 groups on up to 8 standardised number columns and 1,500 rows. K-means always returns groups, so they are reported only if few rows lie halfway between any two centres and the silhouette is at least 0.4. In 24 artificial clouds without groups (stretched, skewed, even and curved), at most 1 may be reported for the test to pass.
- **Odd combinations.** Local outlier factor (Breunig and others, 2000) above 3 with 20 neighbours, leaving out rows with an extreme value in a single column. In simulated clouds without odd rows, the factor stayed below 2.8.

## Cleaning

The original file is never changed. The current data is the result of replaying the recorded steps, and any history can be undone.

Steps that learn from the whole column (filling with a mean, limiting extremes) would let test rows influence a model. Modelling therefore undoes them and learns them again inside each training part. This includes columns calculated from filled values. Where that is impossible, a warning is shown.

## Combining and summary tables

Joining matches rows whose key cells are equal as text; ignoring capitals and spaces is a choice. Empty keys never match. Before a new project is made, the app counts the rows without a partner and warns when repeated keys multiply rows. Tables placed below each other are matched by column name, and a column marks where each row came from.

In a summary table, totals are calculated from the rows, not from the figures shown, so the overall average is not an average of averages. Combinations without rows stay empty; only counts show zero.

Box charts leave out extreme values that lie more than five times the range of the whiskers away, because they would press every box flat. The chart says how many there are and their values, and its table includes them.

## Sample size

Comparisons of averages use the noncentral F distribution, two shares the usual normal formula without pooling the variance of the alternative, and correlations Fisher's z. Surveys use the normal formula, reduced for a finite population. Power for averages is tested against statsmodels, and the others against published examples. Tests are two-sided and groups are equal in size.

## Write-up and notebook

Sentences contain only stored results. A test recorded before the data changed is marked as out of date. The notebook is run in real Python during testing: after every kind of cleaning step each cell must equal the app's, and all 26 methods must give the same p-value. Two differences remain. Values that do not fit their column's type become missing in pandas, so filling and removing also affects them. A test on held-back rows runs on all rows in the notebook. Both are stated in the notebook.

## Models

- scikit-learn 1.8 and LightGBM 4.6, running in the browser.
- Test rows are set aside first. Models are compared by cross-validation on the remaining rows, all on the same splits and always with a baseline. The test rows can be used once, for one model.
- Splits are random (stratified for labels), by group, or by time. With time, training rows always precede the rows used for judging.
- Filling, scaling, encoding and feature selection are fitted on training rows only.
- Runs can only be compared if their target, data, split and measure match.
- **Explanations:** permutation importance on held-out rows, partial dependence, and contributions to single predictions estimated by sampling orders of the features (Shapley values). They describe the model, not the world.
- **What if** changes the input of a model. It does not show what would happen if you changed the real thing.

## Images, signals and texts

- **Measuring.** Images are reduced to at most 256 pixels a side first. Sharpness is the variance of the Laplacian on a 0 to 255 scale, so it depends on that size. The main period of a signal is the first clear peak of its autocorrelation.
- **Copies.** Identical content is found by SHA-256. Near copies of images have 16 × 16 grey versions that differ by at most 3 of 256 levels on average and 20 anywhere. Cropped, mirrored or recoloured copies are missed. For signals and texts only exact copies are found.
- **Similarity.** Items are compared by hand-made descriptions: for images edge directions, light and dark areas and coarse colour; for signals shape, spectrum and level of up to four channels; for texts hashed word counts. A trained network sees much more.
- **Doubtful labels.** At least 8 of the 10 nearest items share another label and at most one shares the item's own. The check only runs if neighbours are right for at least 60% of items. A doubt is a reason to look, not a verdict.
- **How easily labels are told apart.** Accuracy of a nearest-neighbour vote, from training items to the others when there are splits, otherwise leaving each item out. Copies are counted once.
- **Unusual items.** Local outlier factor above 1.8 with the same descriptions, and items that are blank, constant, empty, or 8 times smaller or larger than usual.
- **Map.** Exact t-SNE of up to 1,200 items, started from principal components, so it is the same every time. Only closeness has a meaning.
- **Splits and numbers for training.** New splits keep copies together and labels in proportion. Mean, standard deviation and label weights use training items only.

The planted faults in the practice datasets are listed in `tests/fixtures/planted.json`, and the tests compare them with what is found. In the gestures, exactly the planted labels are doubted. In the road signs, all planted labels are found, together with two correct ones: signs of "no entry" and "stop" look alike to this simple comparison.

## Time series

- **Pattern:** STL decomposition with a steady season.
- **Lasting changes:** steps in the level, found while the trend is allowed to bend, and tested by simulating series without a step. Checks include the Nile series, whose change in 1898 is well known, and curved series without any change.
- **Unusual periods:** distance from trend and season, relative to the usual spread.
- **Forecasts:** last value, last season, moving average, exponential smoothing and ARIMA. They are compared by repeatedly forecasting from past data only. The intervals are widened if they turned out too narrow in that comparison.

## Known limits

- The assumptions listed with an automatic discovery are not checked automatically.
- For images and signals, the app checks the data and does not train neural networks.
- UMAP is not offered, because it is not available for Python in the browser. PCA and t-SNE are.
- A local language model is not included. Small models misread questions unpredictably, and a wrong reading would look like a right answer.
- Chart colours cannot be changed. They were chosen and tested to be told apart with colour blindness, in both themes.

## Sample data

Every dataset lists its source and licence in the app. Datasets marked "Invented for practice" are made by `scripts/build_gallery.py` and `scripts/build_media_samples.py`, with known answers that the tests rely on.

import { bestModel, metrics, models, type Experiment, type Metric, type ModelId, type ModelResult } from '@/core/modelling';
import type { ColumnProfile } from './profile';
import type { Exploration } from './explore';

const text = (v: number) => new Intl.NumberFormat('en', { maximumSignificantDigits: 3 }).format(v);
const errorMetric = (m: Metric) => !metrics[m].higher;

export interface Reading {
  tone: 'good' | 'warn' | 'plain';
  text: string;
}

/** What the scores mean, by fixed rules that are stated in the text. */
export function readRun(run: Pick<Experiment, 'results' | 'config'>): Reading[] {
  const { metric, target } = run.config;
  const best = bestModel(run.results, metric);
  if (!best) return [{ tone: 'warn', text: 'No model could be scored with this measure.' }];
  const readings: Reading[] = [];
  const value = (r: ModelResult) => r.validation[metric]!.mean!;
  const base = run.results.find((r) => r.model === 'baseline');
  const name = models[best.model].name;
  const baseValue = base?.validation[metric]?.mean ?? null;
  const spread = best.validation[metric]?.sd ?? 0;

  if (baseValue !== null) {
    const gain = errorMetric(metric) ? baseValue - value(best) : value(best) - baseValue;
    if (best.model === 'baseline' || gain <= spread) {
      readings.push({ tone: 'warn', text: `No model is clearly better than the baseline. These features, used this way, say little about ${target}.` });
    } else {
      readings.push({
        tone: 'good',
        text: errorMetric(metric)
          ? `${name} does best. Its ${metrics[metric].name.toLowerCase()} is ${text(value(best))}, which is ${Math.round((100 * gain) / baseValue)}% less than the baseline.`
          : `${name} does best, with ${metrics[metric].name} ${text(value(best))} against ${text(baseValue)} for the baseline.`,
      });
    }
  }
  if (best.model !== 'baseline') {
    const order: ModelId[] = ['linear', 'ridge', 'lasso', 'logistic', 'bayes', 'tree', 'knn', 'svm', 'forest', 'boosting'];
    const simpler = run.results
      .filter((r) => r.model !== 'baseline' && r.validation[metric]?.mean != null && order.indexOf(r.model) < order.indexOf(best.model) && Math.abs(value(r) - value(best)) <= spread)
      .sort((a, b) => order.indexOf(a.model) - order.indexOf(b.model))[0];
    if (simpler) readings.push({ tone: 'plain', text: `${models[simpler.model].name} is within one standard deviation of it and is easier to explain.` });
    const inside = best.training[metric]?.mean;
    if (inside != null) {
      const fits = errorMetric(metric) ? value(best) > 1.3 * inside : inside - value(best) > 0.1;
      if (fits) readings.push({ tone: 'warn', text: `${name} does much better on the rows it learned from (${text(inside)}) than on new ones (${text(value(best))}). It fits some noise. A simpler setting or more rows may help.` });
    }
    const perfect = (['rocAuc', 'r2'] as const).some((m) => (best.validation[m]?.mean ?? 0) > 0.995);
    if (perfect) readings.push({ tone: 'warn', text: 'The result is almost perfect. Check that no feature contains the answer or was recorded after it.' });
    if (errorMetric(metric) ? spread > 0.3 * value(best) : spread > 0.1) readings.push({ tone: 'warn', text: 'The scores differ a lot between folds, so the result is uncertain.' });
  }
  return readings;
}

/** Two runs can only be ranked if they answered the same question on the same rows. */
export function comparisonProblem(a: Experiment, b: Experiment): string | null {
  const [x, y] = [a.config, b.config];
  if (x.target !== y.target || x.task !== y.task) return 'They predict different things.';
  if (a.datasetVersion !== b.datasetVersion) return 'The data changed between them.';
  if (x.split !== y.split || x.splitBy !== y.splitBy || x.testShare !== y.testShare || x.folds !== y.folds || x.seed !== y.seed) return 'The rows were split differently.';
  return a.rows.train !== b.rows.train ? 'They used different rows.' : null;
}

/** Columns that should be left out unless the person decides otherwise, with the reason. */
export function doubtfulFeatures(target: string, profiles: ColumnProfile[], exploration: Exploration | null): Map<string, string> {
  const reasons = new Map<string, string>();
  for (const p of profiles) {
    if (p.name === target) continue;
    if (p.roles.some((r) => r.role === 'identifier')) reasons.set(p.name, 'Looks like an identifier, which says nothing about new rows.');
    else if (p.distinct < 2) reasons.set(p.name, 'Has only one value.');
    else if (p.kind === 'category' && p.distinct > 100) reasons.set(p.name, `Has ${p.distinct} labels. Only the 30 most common would be used.`);
    else if (p.kind === 'text') reasons.set(p.name, 'Free text. Its length and most telling words can be used.');
  }
  for (const f of exploration?.findings ?? []) {
    if ((f.type === 'leakage' || f.type === 'redundant') && f.variables.includes(target)) {
      const other = f.variables.find((v) => v !== target);
      if (other) reasons.set(other, `Nearly repeats ${target}. It may contain the answer.`);
    }
  }
  return reasons;
}

export function detectTask(profile: ColumnProfile): Experiment['config']['task'] {
  return profile.kind === 'number' ? 'regression' : 'classification';
}

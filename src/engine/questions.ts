import { analysisSchema, type Analysis } from '@/core/investigation';
import type { Finding } from '@/core/finding';
import { say } from '@/core/names';
import { outcomeFirst, recommendMethods, sideOf } from './analyse';
import type { Exploration } from './explore';
import type { ColumnProfile } from './profile';
import { questionSets, repeatedSets } from './sets';

export interface Question {
  question: string;
  hypothesis: string;
  why: string;
  start: Analysis | null;
}

/** Turns what exploration found, and what the columns look like, into questions worth asking. */
export function suggestQuestions(exploration: Exploration, profiles: ColumnProfile[], limit = 10): Question[] {
  const profile = (name: string) => profiles.find((p) => p.name === name)!;
  // Taking kinds in turn keeps a few strong pairs from filling the whole list.
  const kinds = new Map<string, Question[]>();
  for (const id of exploration.discoveries) {
    const f = exploration.findings.find((item) => item.id === id)!;
    const question = fromFinding(f, profile);
    const kind = f.id.includes('missing ') ? 'gaps' : f.type;
    if (question) kinds.set(kind, [...(kinds.get(kind) ?? []), question]);
  }
  const deepest = Math.max(0, ...[...kinds.values()].map((list) => list.length));
  const fromFindings = Array.from({ length: deepest }, (_, i) => [...kinds.values()].flatMap((list) => list[i] ?? [])).flat();
  const skipped = new Set(exploration.skipped.map((s) => s.column));
  const usable = profiles.filter((p) => !skipped.has(p.name));
  const target = usable.find((p) => p.roles.some((r) => r.role === 'target'));
  const general: Question[] = [];
  const group = usable.find((p) => (p.kind === 'category' || p.kind === 'boolean') && !p.levels && p.distinct >= 2 && p.distinct <= 5);
  for (const set of repeatedSets(usable).slice(0, 2)) {
    const [first, ...later] = set as [string, ...string[]];
    const ordered = !!profile(first).levels;
    const why = `${set.length === 2 ? set.map(say).join(' and ') : set.map(say).join(', ')} look like the same thing, measured ${set.length === 2 ? 'twice' : `${set.length} times`}.`;
    if (group && !ordered) {
      general.push({ question: `Does the change from ${say(first)} to ${say(set.at(-1)!)} depend on ${say(group.name)}?`, hypothesis: `The change is not the same in every group of ${say(group.name)}.`, why, start: analysisSchema.parse({ method: 'mixed-anova', outcome: first, others: [group.name, ...later] }) });
    }
    general.push({
      question: `Is there a change from ${say(first)} to ${say(set.at(-1)!)}?`,
      hypothesis: `${say(set.at(-1)!)} differs from ${say(first)} in the same row.`,
      why,
      // The outcome comes first in a paired test, so a rise is positive.
      start: set.length === 2 ? analysisSchema.parse({ method: ordered ? 'wilcoxon' : 'paired-t', outcome: later[0], others: [first] }) : analysisSchema.parse({ method: ordered ? 'friedman' : 'repeated-anova', outcome: first, others: later }),
    });
  }
  for (const set of questionSets(usable).slice(0, 1)) {
    general.push({ question: `Can the ${set.length} questions with the same answers be added into one score?`, hypothesis: 'The questions measure the same thing.', why: `${set.slice(0, 3).map(say).join(', ')}${set.length > 3 ? ` and ${set.length - 3} more` : ''} use the same scale.`, start: analysisSchema.parse({ method: 'reliability', outcome: set[0], others: set.slice(1) }) });
  }
  if (target) {
    const predictors = usable.filter((p) => p !== target && p.kind !== 'date').slice(0, 8).map((p) => p.name);
    if (target.kind === 'number' && predictors.length) {
      general.push({
        question: `Which columns explain ${say(target.name)}?`,
        hypothesis: `Some of the other columns are related to ${say(target.name)} even when the rest are held constant.`,
        why: `${say(target.name)} looks like an outcome.`,
        start: analysisSchema.parse({ method: 'regression', outcome: target.name, others: predictors }),
      });
    }
  }
  return [...general, ...fromFindings].slice(0, limit);
}

function fromFinding(f: Finding, profile: (name: string) => ColumnProfile): Question | null {
  const [a, b] = f.variables as [string, string];
  // Changes between repeated measurements have their own question.
  if (!b || f.type === 'change') return null;
  // That two columns are empty in the same rows is worth knowing, but no test here takes the gaps of both.
  if (f.id.split(' × ').every((side) => side.startsWith('missing '))) return null;
  const gaps = f.id.split(' × ').find((side) => side.startsWith('missing '))?.slice(8);
  if (gaps) {
    const other = a === gaps ? b : a;
    return {
      question: `Why are values of ${say(gaps)} missing?`,
      hypothesis: `Whether ${say(gaps)} is missing depends on ${say(other)}.`,
      why: f.title,
      start:
        profile(other).kind === 'date'
          ? null
          : profile(other).kind === 'number'
            ? analysisSchema.parse({ method: 'welch-t', outcome: other, others: [gaps], gaps })
            : analysisSchema.parse({ method: 'chi-square', outcome: gaps, others: [other], gaps }),
    };
  }
  if (f.type === 'redundant' || f.type === 'leakage') {
    return { question: `Are ${say(a)} and ${say(b)} two versions of the same thing?`, hypothesis: `${say(a)} and ${say(b)} measure the same thing, so only one should be used.`, why: f.title, start: null };
  }
  if (f.type === 'trend') return { question: `How does ${say(profile(a).kind === 'date' ? b : a)} change over time?`, hypothesis: `The change over time is not explained by the season or by a different mix of rows.`, why: f.title, start: null };
  const [x, y] = [profile(a), profile(b)];
  // The number is the outcome when only one side is a number.
  const [outcome, factor] = outcomeFirst(x, y);
  const measured = (p: ColumnProfile) => p.kind === 'number' || !!p.levels;
  if (f.type === 'curve') {
    const [of, across] = f.title.startsWith(`${say(a)} `) ? [a, b] : [b, a];
    return { question: `At which ${say(across)} is ${say(of)} highest or lowest?`, hypothesis: `${say(of)} does not simply rise or fall with ${say(across)}; it follows a curve.`, why: f.title, start: analysisSchema.parse({ method: 'regression', outcome: of, others: [across], curved: true }) };
  }
  const method = recommendMethods(sideOf(outcome), sideOf(factor))[0]?.method;
  if (!method) return null;
  const relation = outcome.kind === 'number' && factor.kind === 'number' ? `Does ${say(outcome.name)} change with ${say(factor.name)}?` : measured(outcome) && !measured(factor) ? `Does ${say(outcome.name)} differ by ${say(factor.name)}?` : `Is ${say(outcome.name)} related to ${say(factor.name)}?`;
  return { question: relation, hypothesis: `${f.title}, and this is not explained by another column.`, why: f.title, start: analysisSchema.parse({ method, outcome: outcome.name, others: [factor.name] }) };
}

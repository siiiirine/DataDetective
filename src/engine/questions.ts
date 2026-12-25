import { analysisSchema, type Analysis } from '@/core/investigation';
import type { Finding } from '@/core/finding';
import { recommendMethods } from './analyse';
import type { Exploration } from './explore';
import type { ColumnProfile } from './profile';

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
  if (target) {
    const predictors = usable.filter((p) => p !== target && p.kind !== 'date').slice(0, 8).map((p) => p.name);
    if (target.kind === 'number' && predictors.length) {
      general.push({
        question: `Which columns explain ${target.name}?`,
        hypothesis: `Some of the other columns are related to ${target.name} even when the rest are held constant.`,
        why: `${target.name} looks like an outcome.`,
        start: analysisSchema.parse({ method: 'regression', outcome: target.name, others: predictors }),
      });
    }
  }
  return [...general, ...fromFindings].slice(0, limit);
}

function fromFinding(f: Finding, profile: (name: string) => ColumnProfile): Question | null {
  const [a, b] = f.variables as [string, string];
  if (!b) return null;
  const gaps = f.id.split(' × ').find((side) => side.startsWith('missing '))?.slice(8);
  if (gaps) {
    const other = a === gaps ? b : a;
    return {
      question: `Why are values of ${gaps} missing?`,
      hypothesis: `Whether ${gaps} is missing depends on ${other}.`,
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
    return { question: `Are ${a} and ${b} two versions of the same thing?`, hypothesis: `${a} and ${b} measure the same thing, so only one should be used.`, why: f.title, start: null };
  }
  if (f.type === 'trend') return { question: `How does ${profile(a).kind === 'date' ? b : a} change over time?`, hypothesis: `The change over time is not explained by the season or by a different mix of rows.`, why: f.title, start: null };
  const [x, y] = [profile(a), profile(b)];
  // The number is the outcome when only one side is a number.
  const [outcome, factor] = y.kind === 'number' || x.kind !== 'number' ? [y, x] : [x, y];
  if (f.type === 'curve') {
    const [of, across] = f.title.startsWith(`${a} `) ? [a, b] : [b, a];
    return { question: `At which ${across} is ${of} highest or lowest?`, hypothesis: `${of} does not simply rise or fall with ${across}; it follows a curve.`, why: f.title, start: analysisSchema.parse({ method: 'regression', outcome: of, others: [across], curved: true }) };
  }
  const method = recommendMethods(outcome.kind, factor.kind, factor.distinct)[0]?.method;
  if (!method) return null;
  const relation = outcome.kind === 'number' && factor.kind === 'number' ? `Does ${outcome.name} change with ${factor.name}?` : outcome.kind === 'number' ? `Does ${outcome.name} differ by ${factor.name}?` : `Is ${outcome.name} related to ${factor.name}?`;
  return { question: relation, hypothesis: `${f.title}, and this is not explained by another column.`, why: f.title, start: analysisSchema.parse({ method, outcome: outcome.name, others: [factor.name] }) };
}

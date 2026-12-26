import { ArrowLeftRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { analysisSchema, type Analysis, type AnalysisMethod } from '@/core/investigation';
import { fits, methodNeeds, possibleMethods, sideOf, type Side } from '@/engine/analyse';
import type { ColumnProfile } from '@/engine/profile';
import { methods } from '@/stats/methods';
import { Button } from '@/ui/Button';
import { Field, Select, TextInput } from '@/ui/form';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';

const nothing = '';

export function AnalysisForm({ profiles, value, onChange, children }: { profiles: ColumnProfile[]; value: Analysis; onChange: (next: Analysis) => void; children: ReactNode }) {
  const usable = profiles.filter((p) => p.kind !== 'text' || p.missing > 0);
  const profile = (name: string) => profiles.find((p) => p.name === name);
  const side = (name: string, gaps: string | null): Side => (name === gaps ? { kind: 'boolean', groups: 2 } : profile(name) ? sideOf(profile(name)!) : { kind: 'text', groups: 0 });
  const choices = ({ outcome, others, gaps }: Analysis) => possibleMethods(side(outcome, gaps), others[0] ? side(others[0], gaps) : null);
  /** Whether a column can be added after the first one. */
  const joins = (method: AnalysisMethod, name: string, gaps: string | null) => {
    const { other, rest } = methodNeeds[method];
    const { kind, groups, ordered } = side(name, gaps);
    return groups > 1 && !(kind === 'category' && !ordered && groups > 20) && fits(rest ?? other, kind, ordered);
  };

  /** Keeps the chosen method when it still applies, and otherwise takes the recommended one. */
  const change = (next: Partial<Analysis>) => {
    const merged = { ...value, ...next };
    if (merged.gaps && merged.gaps !== merged.outcome && !merged.others.includes(merged.gaps)) merged.gaps = null;
    // Only the gaps of a free-text column can be studied.
    for (const name of [merged.outcome, ...merged.others]) if (profile(name)?.kind === 'text') merged.gaps = name;
    const valid = choices(merged);
    if (!valid.some((v) => v.method === merged.method)) merged.method = valid[0]?.method ?? merged.method;
    // Without a method that fits, the chosen column stays, so that the form can say so and offer to swap the two.
    merged.others = valid.length ? merged.others.filter((name, i) => i === 0 || joins(merged.method, name, merged.gaps)).slice(0, methodNeeds[merged.method].count[1]) : merged.others.slice(0, 1);
    onChange(analysisSchema.parse(merged));
  };

  const first = value.others[0];
  const options = choices(value);
  const chosen = options.find((o) => o.method === value.method);
  const need = methodNeeds[value.method];
  const withGaps = [value.outcome, first].filter((name): name is string => !!name && (profile(name)?.missing ?? 0) > 0);
  const counts = ['one-proportion', 'mcnemar', 'logistic'].includes(value.method);
  const labels = useQuery(JSON.stringify([value.outcome, counts]), (o) => (counts ? dataWorker.call('labels', { column: value.outcome }, o) : Promise.resolve([])));
  const needsLabels = counts && value.gaps !== value.outcome;
  const more = need.count[1] > 1;
  const model = value.method === 'regression' || value.method === 'logistic';

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end gap-4">
        <Field label="Outcome">
          <Select className="max-w-60" value={value.outcome} onChange={(e) => change({ outcome: e.target.value, others: value.others.filter((o) => o !== e.target.value), success: null })}>
            {usable.map((p) => (
              <option key={p.name}>{p.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Compared with">
          <Select className="max-w-60" value={first ?? nothing} onChange={(e) => change({ others: e.target.value === nothing ? [] : [e.target.value, ...value.others.slice(1).filter((o) => o !== e.target.value)] })}>
            <option value={nothing}>Nothing else</option>
            {usable
              .filter((p) => p.name !== value.outcome)
              .map((p) => (
                <option key={p.name}>{p.name}</option>
              ))}
          </Select>
        </Field>
        <Field label="Method">
          <Select className="max-w-72" value={chosen ? value.method : ''} disabled={options.length === 0} onChange={(e) => change({ method: e.target.value as AnalysisMethod })}>
            {!chosen && <option value="">No method fits</option>}
            {options.map((o) => (
              <option key={o.method} value={o.method}>
                {methods[o.method].name}
              </option>
            ))}
          </Select>
        </Field>
        {need.reference && chosen && (
          <Field label={need.reference}>
            <TextInput type="number" step="any" className="w-32" value={value.reference} onChange={(e) => change({ reference: Number(e.target.value) })} />
          </Field>
        )}
        {needsLabels && (
          <Field label="Count">
            <Select className="max-w-52" value={value.success ?? (value.method === 'one-proportion' ? labels.data?.[0] : undefined) ?? ''} onChange={(e) => change({ success: e.target.value || null })}>
              {value.method !== 'one-proportion' && <option value="">Choose for me</option>}
              {(labels.data ?? []).map((label) => (
                <option key={label}>{label}</option>
              ))}
            </Select>
          </Field>
        )}
        <Field label="Confidence">
          <Select value={value.confidence} onChange={(e) => change({ confidence: Number(e.target.value) })}>
            {[0.9, 0.95, 0.99].map((c) => (
              <option key={c} value={c}>
                {c * 100}%
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {chosen ? (
        <p className="text-sm text-muted">{chosen.reason}</p>
      ) : (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <p>No method answers a question about these columns this way round.</p>
          {first && (
            <Button variant="secondary" onClick={() => change({ outcome: first, others: [value.outcome] })}>
              <ArrowLeftRight size={16} aria-hidden /> Swap the columns
            </Button>
          )}
        </div>
      )}
      {withGaps.length > 0 && (
        <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm">
          {withGaps.map((name) => (
            <label key={name} className="flex items-center gap-2">
              <input type="checkbox" checked={value.gaps === name} disabled={profile(name)?.kind === 'text'} onChange={(e) => change({ gaps: e.target.checked ? name : null })} />
              Study whether {name} is missing, not its value
            </label>
          ))}
        </div>
      )}
      {more && chosen && (
        <fieldset className="text-sm">
          <legend className="text-muted">{need.also}</legend>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-2">
            {profiles
              .filter((p) => p.name !== value.outcome && p.name !== first && joins(value.method, p.name, value.gaps))
              .map((p) => (
                <label key={p.name} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={value.others.includes(p.name)}
                    disabled={!value.others.includes(p.name) && value.others.length >= need.count[1] && need.count[1] > 2}
                    onChange={(e) => change({ others: e.target.checked ? [...value.others.slice(0, need.count[1] - 1), p.name] : value.others.filter((o) => o !== p.name) })}
                  />
                  {p.name}
                </label>
              ))}
          </div>
          {value.others.length > 1 && /order they were taken/.test(need.also ?? '') && <p className="mt-3">Order used: {[value.outcome, ...value.others.filter((name) => fits(need.rest ?? need.other, side(name, value.gaps).kind, side(name, value.gaps).ordered))].join(', ')}</p>}
          {model && (
            <label className="mt-3 flex items-center gap-2">
              <input type="checkbox" checked={value.curved} onChange={(e) => change({ curved: e.target.checked })} />
              Allow number columns to follow a curve
            </label>
          )}
        </fieldset>
      )}
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

/** A sensible first request for a dataset: the first number column, on its own. */
export function firstAnalysis(profiles: ColumnProfile[]): Analysis | null {
  const usable = profiles.filter((p) => p.kind !== 'text' && p.kind !== 'date' && p.distinct > 1 && !p.roles.some((r) => r.role === 'identifier'));
  const outcome = usable.find((p) => p.kind === 'number') ?? usable[0];
  if (!outcome) return null;
  const kind = outcome.kind === 'number' ? 'one-sample-t' : 'one-proportion';
  return analysisSchema.parse({ method: kind, outcome: outcome.name, reference: kind === 'one-proportion' ? 0.5 : 0 });
}

import type { ReactNode } from 'react';
import { columnKinds, type TypeChoice } from '@/core/project';
import { inLevels, type ColumnProfile } from '@/engine/profile';
import { useSession } from '@/session/session';
import { ErrorNotice } from '@/ui/ErrorNotice';
import { Field, Select } from '@/ui/form';
import { count, date, number, percent } from '@/ui/format';
import { HistogramStrip } from '@/ui/Histogram';
import { ProgressNotice } from '@/ui/ProgressNotice';
import { useQuery } from '@/ui/useQuery';
import { dataWorker } from '@/workers/clients';

const kindNames = { number: 'Number', date: 'Date', category: 'Category', text: 'Text', boolean: 'Yes/no' };

export function ColumnPanel({ name }: { name: string }) {
  const { overview, report, project } = useSession((s) => s.open!);
  const { progress, changeSettings } = useSession();
  const query = useQuery(overview.version, (options) => dataWorker.call('profile', null, options));
  const profile = query.data?.find((p) => p.name === name);
  const inference = report.inferences[name];
  const kind = overview.columns.find((c) => c.name === name)!.kind;
  const choice = project.settings.types?.[name];
  const setType = (type: TypeChoice) => void changeSettings({ types: { ...project.settings.types, [name]: type } });

  return (
    <aside aria-label={`Column ${name}`} className="grid gap-4 rounded-lg border border-line bg-surface p-4 text-sm lg:sticky lg:top-4">
      <h2 className="truncate text-base font-semibold" title={name}>
        {name}
      </h2>
      {inference && inference.kind === kind && (
        <div className="grid gap-2">
          <Field label="Type">
            <Select value={kind} disabled={!!progress} onChange={(e) => setType({ kind: e.target.value as TypeChoice['kind'] })}>
              {columnKinds.map((value) => (
                <option key={value} value={value}>
                  {kindNames[value]}
                </option>
              ))}
            </Select>
          </Field>
          {kind === 'date' && choice?.dateOrder && (
            <Field label="Date order">
              <Select value={choice.dateOrder} disabled={!!progress} onChange={(e) => setType({ kind, dateOrder: e.target.value as 'dmy' })}>
                <option value="dmy">Day first</option>
                <option value="mdy">Month first</option>
              </Select>
            </Field>
          )}
          {kind === 'number' && inference.reason.includes('Commas') && (
            <Field label="Commas mark">
              <Select
                value={choice?.comma ?? (inference.reason.includes('decimals.') && !inference.reason.includes('thousands') ? 'decimal' : 'thousands')}
                disabled={!!progress}
                onChange={(e) => setType({ kind, comma: e.target.value as 'decimal' })}
              >
                <option value="thousands">Thousands (1,234)</option>
                <option value="decimal">Decimals (1,234 is about one)</option>
              </Select>
            </Field>
          )}
          <p className="text-muted">{inference.reason}</p>
        </div>
      )}
      {query.error && <ErrorNotice error={query.error} />}
      {!profile && !query.error && <ProgressNotice progress={query.progress} />}
      {profile?.levels && !inference?.reason.includes(profile.levels.join(' < ')) && <p className="text-muted">In order, from lowest to highest: {profile.levels.join(' < ')}.</p>}
      {profile && <ProfileDetails profile={profile} />}
    </aside>
  );
}

function ProfileDetails({ profile: p }: { profile: ColumnProfile }) {
  const present = p.rows - p.missing - p.unreadable;
  return (
    <>
      {p.histogram && <HistogramStrip bins={p.histogram} dates={p.kind === 'date'} name={p.name} />}
      {p.top && (
        <div>
          <ol className="grid gap-1.5">
            {inLevels(p).slice(0, 6).map(({ value, count: n }) => (
              <li key={value} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3">
                <span className="truncate whitespace-pre">{value}</span>
                <span className="font-mono text-muted">{percent(n, present)}</span>
                <span aria-hidden className="col-span-2 h-1 rounded bg-raised">
                  <span className="block h-full rounded bg-data" style={{ width: `${(100 * n) / present}%` }} />
                </span>
              </li>
            ))}
          </ol>
          {p.distinct > 6 && <p className="mt-2 text-muted">and {count(p.distinct - 6)} more</p>}
        </div>
      )}
      <dl className="grid gap-1.5">
        <Row label="Missing">{p.missing === 0 ? 'None' : `${count(p.missing)} (${percent(p.missing, p.rows)})`}</Row>
        {p.unreadable > 0 && <Row label="Does not fit the type">{`${count(p.unreadable)} (${percent(p.unreadable, p.rows)})`}</Row>}
        <Row label="Different values">{count(p.distinct)}</Row>
        {p.numeric && (
          <>
            <Row label="Mean">{number(p.numeric.mean)}</Row>
            <Row label="Median">{number(p.numeric.median)}</Row>
            <Row label="Standard deviation">{number(p.numeric.sd)}</Row>
            <Row label="Minimum">{number(p.numeric.min)}</Row>
            <Row label="Lower quartile">{number(p.numeric.q1)}</Row>
            <Row label="Upper quartile">{number(p.numeric.q3)}</Row>
            <Row label="Maximum">{number(p.numeric.max)}</Row>
            <Row label="Skewness">{number(p.numeric.skewness)}</Row>
            {p.numeric.infinite > 0 && <Row label="Infinite">{count(p.numeric.infinite)}</Row>}
          </>
        )}
        {p.dates && (
          <>
            <Row label="First">{date(p.dates.min)}</Row>
            <Row label="Last">{date(p.dates.max)}</Row>
            <Row label="Typical gap">{`${number(p.dates.medianGapDays)} days`}</Row>
            <Row label="Largest gap">{`${number(p.dates.largestGapDays)} days`}</Row>
          </>
        )}
        {p.text && (
          <>
            <Row label="Average length">{`${number(p.text.meanLength)} characters`}</Row>
            <Row label="Longest">{`${count(p.text.longest)} characters`}</Row>
            <Row label="Different words">{count(p.text.vocabulary)}</Row>
          </>
        )}
      </dl>
      {p.roles.map(({ role, reason }) => (
        <p key={role} className="rounded bg-raised px-3 py-2">
          <span className="font-medium">{role === 'identifier' ? 'Possibly an identifier.' : 'Possibly an outcome to predict.'}</span>{' '}
          <span className="text-muted">{reason}</span>
        </p>
      ))}
    </>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right font-mono tabular-nums">{children}</dd>
    </div>
  );
}

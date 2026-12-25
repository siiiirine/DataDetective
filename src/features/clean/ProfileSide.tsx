import type { ColumnProfile } from '@/engine/profile';
import { count, number, percent } from '@/ui/format';
import { HistogramStrip } from '@/ui/Histogram';

/** The shape and main figures of one column, to be shown next to another. */
export function ProfileSide({ title, profile }: { title: string; profile: ColumnProfile }) {
  const present = profile.rows - profile.missing - profile.unreadable;
  return (
    <div className="grid content-start gap-2">
      <h3 className="text-muted">
        {title}: {profile.name}
      </h3>
      {profile.histogram && <HistogramStrip bins={profile.histogram} dates={profile.kind === 'date'} name={`${profile.name}, ${title.toLowerCase()}`} />}
      {profile.top && (
        <ul className="grid gap-1">
          {profile.top.slice(0, 5).map((t) => (
            <li key={t.value} className="flex justify-between gap-4">
              <span className="truncate whitespace-pre">{t.value}</span>
              <span className="font-mono text-muted">{percent(t.count, present)}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-muted">
        {count(profile.missing)} missing{profile.unreadable > 0 && `, ${count(profile.unreadable)} unreadable`}
        {profile.numeric && `, mean ${number(profile.numeric.mean)}, median ${number(profile.numeric.median)}`}
      </p>
    </div>
  );
}

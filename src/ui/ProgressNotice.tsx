import type { Progress } from '@/workers/protocol';

export function ProgressNotice({ progress }: { progress: Progress | null }) {
  const label = progress?.label ?? 'Starting';
  const percent = progress?.fraction == null ? null : Math.round(progress.fraction * 100);
  return (
    <div className="text-sm">
      <div className="flex flex-wrap justify-between gap-x-4 text-muted">
        <p role="status">{label}</p>
        {progress?.detail && <p className="tabular-nums">{progress.detail}</p>}
      </div>
      <div
        role="progressbar"
        aria-label="Progress"
        aria-valuemin={0}
        aria-valuemax={100}
        {...(percent === null ? {} : { 'aria-valuenow': percent })}
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-raised"
      >
        <div
          className={`h-full rounded-full bg-data ${percent === null ? 'animate-[sweep_1.6s_ease-in-out_infinite]' : 'transition-[width]'}`}
          style={{ width: percent === null ? '30%' : `${percent}%` }}
        />
      </div>
    </div>
  );
}

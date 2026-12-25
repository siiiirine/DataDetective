import { useSlider } from './useSlider';

/** Switches between parts of one stage. */
export function ViewSwitch<V extends string>({ views, view, onChange }: { views: Record<V, string>; view: V; onChange: (view: V) => void }) {
  const box = useSlider<HTMLDivElement>(view, '[aria-pressed="true"]');
  return (
    <div ref={box} role="group" aria-label="View" className="relative flex flex-wrap gap-1 overflow-clip [overflow-clip-margin:4px] justify-self-start rounded-lg border border-line bg-surface p-1">
      <span aria-hidden className="slider rounded-[11px] bg-action" />
      {(Object.entries(views) as [V, string][]).map(([key, name]) => (
        <button
          key={key}
          type="button"
          aria-pressed={view === key}
          onClick={() => onChange(key)}
          className="relative min-h-8 rounded-[11px] px-3.5 text-sm font-medium text-muted hover:text-ink aria-pressed:text-action-ink"
        >
          {name}
        </button>
      ))}
    </div>
  );
}

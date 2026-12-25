import { create } from 'zustand';
import { z } from '@/core/zod';
import { exploreDefaults } from '@/engine/explore';

const key = 'datadetective:settings';
export const exploreLimits = { sampleSize: { min: 1000, max: 200_000 }, maxColumns: { min: 5, max: 100 } };

const schema = z.object({
  /** Guided shows what each stage is for and what to do next. Advanced opens every setting instead. */
  mode: z.enum(['guided', 'advanced']).default('guided'),
  sampleSize: z.number().int().min(exploreLimits.sampleSize.min).max(exploreLimits.sampleSize.max).default(exploreDefaults.sampleSize),
  maxColumns: z.number().int().min(exploreLimits.maxColumns.min).max(exploreLimits.maxColumns.max).default(exploreDefaults.maxColumns),
});
export type Settings = z.infer<typeof schema>;

function initial(): Settings {
  try {
    return schema.parse(JSON.parse(localStorage.getItem(key) ?? '{}'));
  } catch {
    // Blocked storage or an unreadable entry: the defaults still work.
    return schema.parse({});
  }
}

export const useSettings = create<Settings & { change: (next: Partial<Settings>) => void }>((set, get) => ({
  ...initial(),
  change: (next) => {
    const { mode, sampleSize, maxColumns } = { ...get(), ...next };
    const settings = { mode, sampleSize, maxColumns };
    set(settings);
    try {
      localStorage.setItem(key, JSON.stringify(settings));
    } catch {
      // The choice lasts for this visit only.
    }
  },
}));

/** Read when a call is made, so every stage explores with the same limits. */
export const limitsNow = () => {
  const { sampleSize, maxColumns } = useSettings.getState();
  return { sampleSize, maxColumns };
};

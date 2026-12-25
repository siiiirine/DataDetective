import { flushSync } from 'react-dom';
import { pagesFade } from './motion';
import { create } from 'zustand';

export type Theme = 'dark' | 'light';
const key = 'datadetective:theme';

function initial(): Theme {
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    // Storage can be blocked; the system preference still works.
  }
  return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}

export const useTheme = create<{ theme: Theme; toggle: (from?: { x: number; y: number }) => void }>((set, get) => ({
  theme: initial(),
  toggle: (from) => {
    const theme = get().theme === 'dark' ? 'light' : 'dark';
    // The change is part of the transition, so charts and page turn together.
    const change = () => {
      apply(theme);
      flushSync(() => set({ theme }));
    };
    const root = document.documentElement;
    if (from && pagesFade()) {
      root.style.setProperty('--turn-x', `${from.x}px`);
      root.style.setProperty('--turn-y', `${from.y}px`);
      root.dataset.turning = '';
      void document.startViewTransition(change).finished.finally(() => delete root.dataset.turning);
    } else change();
    try {
      localStorage.setItem(key, theme);
    } catch {
      // The choice lasts for this visit only.
    }
  },
}));

function apply(theme: Theme) {
  document.documentElement.dataset.theme = theme;
}
apply(useTheme.getState().theme);

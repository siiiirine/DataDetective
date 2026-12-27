import { useCallback, useEffect, useRef, useState } from 'react';
import { toAppError, type AppError } from '@/core/errors';
import type { CallOptions, Progress } from '@/workers/protocol';

export interface Query<T> {
  data: T | null;
  error: AppError | null;
  loading: boolean;
  progress: Progress | null;
  /** True when "data" belongs to an earlier request and is being replaced. */
  stale: boolean;
  /** Asks again, for example after a lost connection. */
  retry: () => void;
}

/** Runs a worker request whenever the key changes, cancelling the previous one. */
export function useQuery<T>(asked: string, request: (options: Required<CallOptions>) => Promise<T>): Query<T> {
  const [state, setState] = useState<{ key: string; data: T | null; error: AppError | null }>({ key: '', data: null, error: null });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const key = `${attempt} ${asked}`;
  const [progress, setProgress] = useState<Progress | null>(null);
  const latest = useRef(request);
  useEffect(() => {
    latest.current = request;
  });

  useEffect(() => {
    const controller = new AbortController();
    const live = () => !controller.signal.aborted;
    latest
      .current({ signal: controller.signal, onProgress: (p) => live() && setProgress(p) })
      .then((data) => live() && setState({ key, data, error: null }))
      .catch((error: unknown) => live() && setState((s) => ({ key, data: s.data, error: toAppError(error) })))
      .finally(() => live() && setProgress(null));
    return () => controller.abort();
  }, [key]);

  const loading = state.key !== key;
  return { data: state.data, error: loading ? null : state.error, loading, progress, stale: loading && state.data !== null, retry };
}

import { useCallback, useEffect, useRef, useState } from 'react';
import { toAppError, type AppError } from '@/core/errors';
import type { CallOptions, Progress } from '@/workers/protocol';

export type TaskState<T> =
  | { status: 'idle' }
  | { status: 'running'; progress: Progress | null }
  | { status: 'success'; value: T }
  | { status: 'error'; error: AppError };

/** Runs one cancellable job at a time. Starting again, or leaving the page, cancels the previous run. */
export function useTask<T>(job: (options: Required<CallOptions>) => Promise<T>) {
  const [state, setState] = useState<TaskState<T>>({ status: 'idle' });
  const current = useRef<AbortController | null>(null);

  const run = useCallback(async () => {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const update = (next: TaskState<T>) => {
      if (current.current === controller) setState(next);
    };
    update({ status: 'running', progress: null });
    try {
      const value = await job({
        signal: controller.signal,
        onProgress: (progress) => update({ status: 'running', progress }),
      });
      update({ status: 'success', value });
    } catch (error) {
      update({ status: 'error', error: toAppError(error) });
    }
  }, [job]);

  const cancel = useCallback(() => current.current?.abort(), []);

  useEffect(
    () => () => {
      const controller = current.current;
      current.current = null;
      controller?.abort();
    },
    [],
  );

  return { state, run, cancel };
}

import type { AppError, ErrorCode } from '@/core/errors';
import { Button } from './Button';

const copy: Record<ErrorCode, { title: string; advice: string }> = {
  'invalid-input': { title: 'That input cannot be used', advice: 'Correct it and try again.' },
  unsupported: { title: 'Not supported here', advice: 'Try a different format or a current browser.' },
  cancelled: { title: 'Cancelled', advice: 'Nothing was changed.' },
  'resource-limit': { title: 'Not enough memory', advice: 'Close other tabs or use fewer rows, then try again.' },
  connection: { title: 'The connection was lost', advice: 'Check your internet connection, then try again. What has arrived is kept, and your data has not left this device.' },
  internal: { title: 'Something went wrong', advice: 'Try again. Your data has not left this device.' },
};

/** "onRetry" adds a button where trying again can help. */
export function ErrorNotice({ error, onRetry }: { error: AppError; onRetry?: (() => void) | undefined }) {
  const { title, advice } = copy[error.code];
  const cancelled = error.code === 'cancelled';
  return (
    <div
      role={cancelled ? 'status' : 'alert'}
      className={`rounded-md border-l-2 bg-raised px-4 py-3 text-sm ${cancelled ? 'border-muted' : 'border-bad'}`}
    >
      <p className="font-medium">{title}</p>
      {!cancelled && <p className="mt-1 break-words text-muted">{error.message}</p>}
      <p className="mt-1 text-muted">{advice}</p>
      {onRetry && ['connection', 'internal', 'resource-limit'].includes(error.code) && (
        <Button variant="secondary" className="mt-3" onClick={onRetry}>
          Try again
        </Button>
      )}
    </div>
  );
}

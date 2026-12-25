import type { AppError, ErrorCode } from '@/core/errors';

const copy: Record<ErrorCode, { title: string; advice: string }> = {
  'invalid-input': { title: 'That input cannot be used', advice: 'Correct it and try again.' },
  unsupported: { title: 'Not supported here', advice: 'Try a different format or a current browser.' },
  cancelled: { title: 'Cancelled', advice: 'Nothing was changed.' },
  'resource-limit': { title: 'Not enough memory', advice: 'Close other tabs or use fewer rows, then try again.' },
  internal: { title: 'Something went wrong', advice: 'Try again. Your data has not left this device.' },
};

export function ErrorNotice({ error }: { error: AppError }) {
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
    </div>
  );
}

/** Every failure maps to one of these, and each has a matching interface state. */
export type ErrorCode = 'invalid-input' | 'unsupported' | 'cancelled' | 'resource-limit' | 'connection' | 'internal';

export class AppError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'AppError';
    this.code = code;
  }
}

export function toAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (error instanceof DOMException && error.name === 'AbortError') return new AppError('cancelled', 'Cancelled.');
  // Engines report exhausted memory as a RangeError when allocating typed arrays.
  if (error instanceof RangeError && /alloc|memory|array (buffer )?length/i.test(error.message)) {
    return new AppError('resource-limit', 'This browser tab ran out of memory.', { cause: error });
  }
  return new AppError('internal', error instanceof Error ? error.message : String(error), { cause: error });
}

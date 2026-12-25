import { Check, Copy } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Button } from './Button';

/** Copies text and says whether that worked, because browsers may refuse. */
export function CopyButton({ text, children }: { text: string | (() => string); children: ReactNode }) {
  const [state, setState] = useState<'idle' | 'copied' | 'refused'>('idle');
  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), 2500);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(typeof text === 'function' ? text() : text);
      setState('copied');
    } catch {
      setState('refused');
    }
  };
  return (
    <span className="inline-flex items-center gap-2">
      <Button variant="secondary" onClick={() => void copy()}>
        {state === 'copied' ? <Check size={16} aria-hidden className="text-good" /> : <Copy size={16} aria-hidden />}
        {children}
      </Button>
      <span role="status" className={state === 'refused' ? 'text-sm text-bad' : 'sr-only'}>
        {state === 'copied' ? 'Copied' : state === 'refused' ? 'The browser did not allow copying.' : ''}
      </span>
    </span>
  );
}

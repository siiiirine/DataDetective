import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

/** A native dialog: the browser keeps the focus inside, closes it with Escape and returns the focus afterwards. */
export function Dialog({ title, onClose, wide = false, children }: { title: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = box.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={box}
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      // A click that lands on the dialog itself is on the space around its content.
      onClick={(event) => event.target === event.currentTarget && onClose()}
      className={`m-auto max-h-[92dvh] w-[calc(100vw-2rem)] overflow-auto rounded-lg border border-line bg-surface shadow-lift ${wide ? 'max-w-5xl' : 'max-w-lg'}`}
    >
      <div className="p-5 sm:p-6">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 id={id} className="min-w-0 text-xl font-semibold break-words">
            {title}
          </h2>
          <button type="button" aria-label="Close" onClick={onClose} className="-m-1.5 rounded-md p-1.5 text-muted hover:bg-raised hover:text-ink">
            <X size={20} aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

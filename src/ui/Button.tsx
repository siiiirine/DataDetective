import type { ButtonHTMLAttributes } from 'react';

const styles = {
  primary: 'bg-action text-action-ink hover:opacity-85',
  secondary: 'border border-line bg-surface text-ink hover:border-muted hover:bg-raised',
};

export function Button({
  variant = 'primary',
  className = '',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof styles }) {
  return (
    <button
      type="button"
      className={`inline-flex min-h-9 items-center justify-center gap-2 rounded-md px-3.5 text-sm font-medium active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-60 ${styles[variant]} ${className}`}
      {...props}
    />
  );
}

import React from 'react';
import { cn } from '@/lib/utils';

/** On or off, taking effect at once. */
export function Switch({ checked, onChange, className, ...props }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'type' | 'role'>) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={cn('relative h-4 w-7 shrink-0 rounded-full transition-colors', checked ? 'bg-primary' : 'bg-muted-foreground/50', className)}
      {...props}
    >
      <span className={cn('absolute left-0.5 top-0.5 size-3 rounded-full bg-white transition-transform', checked && 'translate-x-3')} />
    </button>
  );
}

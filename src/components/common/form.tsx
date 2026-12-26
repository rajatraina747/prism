import React from 'react';
import { CommitInput } from '@/components/common';
import { cn } from '@/lib/utils';

// What a list of options is made of (ROADMAP, Design language).

/** Names down the left and what sets them beside it, so either can be read
 * straight down. */
export function Fields({ className, children }: { className?: string; children: React.ReactNode }) {
  return <div className={cn('grid grid-cols-[8.5rem_minmax(0,1fr)] items-center gap-x-4 gap-y-2', className)}>{children}</div>;
}

/** One of them. `id` is the text box it names; a menu or a button has a name
 * of its own. Without a name it's more about the one above. */
export function Field({ label, id, children }: { label?: string; id?: string; children: React.ReactNode }) {
  return (
    <>
      {label && (id
        ? <label htmlFor={id} className="text-sm text-muted-foreground">{label}</label>
        : <span className="text-sm text-muted-foreground">{label}</span>)}
      <div className="col-start-2 flex min-w-0 items-center gap-2">{children}</div>
    </>
  );
}

/** A box to type in. What's typed counts once you leave it, or on Enter. */
export function TextField({ className, ...props }: React.ComponentProps<typeof CommitInput>) {
  return (
    <CommitInput
      spellCheck={false}
      autoCapitalize="off"
      autoCorrect="off"
      {...props}
      className={cn('h-7 w-full min-w-0 rounded-md border bg-input px-2.5 text-sm text-foreground outline-hidden focus:border-ring aria-invalid:border-destructive', className)}
    />
  );
}
